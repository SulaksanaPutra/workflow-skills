#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE_LABELS = [
  ['type:spec', '5319E7', 'Parent capability specification'],
  ['type:feature', '1D76DB', 'End-to-end vertical feature slice'],
  ['type:chore', '6A737D', 'Prefactoring, tooling, or verification task'],
  ['type:bug', 'D73A4A', 'Defect or regression fix'],
  ['area:ui', '0E8A16', 'Frontend UI, components, and responsive layout'],
  ['area:api', '0052CC', 'Backend API routes, actions, and services'],
  ['area:db', 'FBCA04', 'Database schema, migrations, and queries'],
  ['area:infra', '586069', 'Build, CI, runtime, or test harness'],
  ['priority:p0', 'B60205', 'Critical blocker / foundation path'],
  ['priority:p1', 'D93F0B', 'Core capability path'],
  ['priority:p2', 'FBCA04', 'Secondary capability or polish'],
  ['size:S', 'C2E0C6', 'Small single-context slice'],
  ['size:M', 'FEF2C0', 'Medium single-context slice'],
  ['size:L', 'F9D0C4', 'Oversized slice — split recommended'],
  ['status:backlog', 'E4E669', 'Kanban: Blocked by upstream work'],
  ['status:ready', '0E8A16', 'Kanban: Unblocked and ready to claim'],
  ['status:in-progress', '1D76DB', 'Kanban: Actively being implemented'],
  ['status:in-review', '5319E7', 'Kanban: Pull request or verification review'],
  ['ready-for-agent', '0E8A16', 'Self-contained and ready for autonomous agent execution'],
  ['needs-human', 'D93F0B', 'Requires human input, credentials, or product decision'],
];

function parseArgs(argv) {
  const out = { dryRun: false, allowLarge: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--allow-large') out.allowLarge = true;
    else if (a === '--manifest') out.manifest = argv[++i];
    else if (a === '--repo') out.repo = argv[++i];
    else if (a === '--project') out.project = Number(argv[++i]);
    else if (a === '--assign') out.assign = argv[++i];
  }
  return out;
}

function gh(args, { allowFail = false } = {}) {
  const res = spawnSync('gh', args, { encoding: 'utf8' });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`gh ${args.join(' ')} failed (${res.status}): ${(res.stderr || res.stdout || '').trim()}`);
  }
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function slugify(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isIssueRef(ref) {
  return /^#?\d+$/.test(String(ref).trim());
}

function validateAndTopoSort(tickets, { allowLarge }) {
  if (!Array.isArray(tickets) || !tickets.length) {
    throw new Error('Manifest "tickets" must be a non-empty array.');
  }
  const byKey = new Map();
  for (const t of tickets) {
    if (!t.key || !t.title || !t.parentIssue) {
      throw new Error(`Each ticket requires "key", "title", and "parentIssue". Invalid ticket: ${JSON.stringify(t)}`);
    }
    if (byKey.has(t.key)) throw new Error(`Duplicate ticket key: "${t.key}"`);
    const sz = String(t.size || 'M').toUpperCase();
    if (!['S', 'M', 'L'].includes(sz)) throw new Error(`Ticket ${t.key} has invalid size "${t.size}" (expected S, M, or L).`);
    if (sz === 'L' && !allowLarge) {
      throw new Error(
        `Ticket ${t.key} ("${t.title}") is marked size:L. Split oversized slices into S/M vertical slices or pass --allow-large if explicitly approved.`
      );
    }
    t._size = sz;
    if (!t.body && !t.bodyFile) {
      if (!t.whatToBuild || !Array.isArray(t.acceptanceCriteria) || !t.acceptanceCriteria.length) {
        throw new Error(`Ticket ${t.key} requires "whatToBuild" and non-empty "acceptanceCriteria" (or explicit "body").`);
      }
      if (!Array.isArray(t.references) || !t.references.length) {
        throw new Error(`Ticket ${t.key} requires non-empty "references" anchoring to governing spec/docs/prototypes.`);
      }
    }
    byKey.set(t.key, t);
  }

  const inDeg = new Map();
  const adj = new Map();
  for (const t of tickets) {
    inDeg.set(t.key, 0);
    adj.set(t.key, []);
  }
  for (const t of tickets) {
    for (const rawDep of t.blockedBy || []) {
      const dep = String(rawDep).trim();
      if (isIssueRef(dep)) continue;
      if (!byKey.has(dep)) {
        throw new Error(`Ticket ${t.key} references unknown blockedBy key "${dep}" (not in manifest and not a #number).`);
      }
      if (dep === t.key) throw new Error(`Ticket ${t.key} cannot block itself.`);
      adj.get(dep).push(t.key);
      inDeg.set(t.key, inDeg.get(t.key) + 1);
    }
  }

  const queue = [...inDeg.entries()].filter(([, d]) => d === 0).map(([k]) => k);
  const ordered = [];
  while (queue.length) {
    const k = queue.shift();
    ordered.push(byKey.get(k));
    for (const next of adj.get(k)) {
      inDeg.set(next, inDeg.get(next) - 1);
      if (inDeg.get(next) === 0) queue.push(next);
    }
  }
  if (ordered.length !== tickets.length) {
    const stuck = [...inDeg.entries()].filter(([, d]) => d > 0).map(([k]) => k);
    throw new Error(`Dependency cycle detected among tickets: ${stuck.join(', ')}`);
  }
  return ordered;
}

function renderTicketBody(ticket, parentNum, resolvedBlockers, keyMap) {
  if (ticket.bodyFile || ticket.body) {
    let raw = ticket.bodyFile ? fs.readFileSync(ticket.bodyFile, 'utf8') : ticket.body;
    for (const [k, v] of keyMap.entries()) {
      raw = raw.replaceAll(`{{${k}}}`, `#${v.number}`);
    }
    return raw;
  }

  const ac = ticket.acceptanceCriteria.map((c) => `- [ ] ${String(c).replace(/^- \[[ x]\]\s*/i, '')}`).join('\n');
  const refs = ticket.references.map((r) => `- ${String(r).replace(/^-\s*/, '')}`).join('\n');
  const blockedSection =
    resolvedBlockers.length === 0
      ? 'None (can start immediately)'
      : resolvedBlockers.map((b) => `- #${b.number}${b.title ? ` — ${b.title}` : ''}`).join('\n');
  const dodList =
    Array.isArray(ticket.definitionOfDone) && ticket.definitionOfDone.length
      ? ticket.definitionOfDone
      : [
          'Automated behavioral tests cover acceptance criteria at the agreed testing seam',
          'Typecheck, lint, and build pass with zero regressions',
        ];
  const dod = dodList.map((d) => `- [ ] ${String(d).replace(/^- \[[ x]\]\s*/i, '')}`).join('\n');

  let text = [
    '## Parent',
    `#${parentNum}`,
    '',
    '## What to build',
    ticket.whatToBuild.trim(),
    '',
    '## Acceptance criteria',
    ac,
    '',
    '## References',
    refs,
    '',
    '## Blocked by',
    blockedSection,
    '',
    '## Definition of done',
    dod,
    '',
  ].join('\n');

  for (const [k, v] of keyMap.entries()) {
    text = text.replaceAll(`{{${k}}}`, `#${v.number}`);
  }
  return text;
}

function trySyncProject(owner, projectNumber, issueUrl, targetStatus) {
  if (!projectNumber) return { synced: false, warning: null };
  const addRes = gh(['project', 'item-add', String(projectNumber), '--owner', owner, '--url', issueUrl, '--format', 'json'], {
    allowFail: true,
  });
  if (!addRes.ok) {
    if (/read:project|project/i.test(addRes.stderr)) {
      return {
        synced: false,
        warning: "GitHub token lacks 'project' scope for Projects v2 board sync. Run: gh auth refresh -s project",
      };
    }
    return { synced: false, warning: `Project item-add skipped: ${addRes.stderr}` };
  }
  let itemId = null;
  try {
    itemId = JSON.parse(addRes.stdout).id;
  } catch {}
  const fieldsRes = gh(['project', 'field-list', String(projectNumber), '--owner', owner, '--format', 'json'], { allowFail: true });
  if (fieldsRes.ok && itemId) {
    try {
      const { fields } = JSON.parse(fieldsRes.stdout);
      const statusField = (fields || []).find((f) => f.name === 'Status' && Array.isArray(f.options));
      const projRes = gh(['project', 'view', String(projectNumber), '--owner', owner, '--format', 'json'], { allowFail: true });
      const projectId = projRes.ok ? JSON.parse(projRes.stdout).id : null;
      if (statusField && projectId) {
        const candidates = targetStatus === 'Ready' ? ['Ready', 'Todo', 'Backlog'] : ['Backlog', 'Todo'];
        const opt = candidates.map((n) => statusField.options.find((o) => o.name.toLowerCase() === n.toLowerCase())).find(Boolean);
        if (opt) {
          gh(
            [
              'project',
              'item-edit',
              '--project-id',
              projectId,
              '--id',
              itemId,
              '--field-id',
              statusField.id,
              '--single-select-option-id',
              opt.id,
            ],
            { allowFail: true }
          );
        }
      }
    } catch {}
  }
  return { synced: true, warning: null };
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.manifest) {
    console.error(
      'Usage: node publish-tickets.mjs --manifest <path.json> [--repo owner/name] [--project N] [--assign login] [--allow-large] [--dry-run]'
    );
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
  const ordered = validateAndTopoSort(manifest.tickets || [], { allowLarge: args.allowLarge });

  const featureLabels = new Set();
  for (const t of ordered) {
    if (t.feature) featureLabels.add(`feature:${slugify(t.feature)}`);
  }

  if (args.dryRun) {
    const simMap = new Map();
    const rendered = [];
    ordered.forEach((t, idx) => {
      const simNum = 100 + idx + 1;
      const parentNum = Number(String(t.parentIssue).replace(/^#/, ''));
      const blockers = (t.blockedBy || []).map((dep) => {
        const d = String(dep).trim();
        if (simMap.has(d)) return simMap.get(d);
        return { number: Number(d.replace(/^#/, '')), title: 'External blocker' };
      });
      const body = renderTicketBody(t, parentNum, blockers, simMap);
      const labels = [
        `type:${t.type || 'feature'}`,
        `priority:${t.priority || 'p1'}`,
        `size:${t._size}`,
        blockers.length === 0 ? 'status:ready' : 'status:backlog',
        'ready-for-agent',
        ...(t.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(t.feature ? [`feature:${slugify(t.feature)}`] : []),
      ];
      const rec = {
        key: t.key,
        simulatedNumber: simNum,
        parentIssue: `#${parentNum}`,
        title: t.title,
        labels: [...new Set(labels)],
        blockedBy: blockers.map((b) => `#${b.number}`),
        isImmediateFrontier: blockers.length === 0,
        body,
      };
      simMap.set(t.key, { number: simNum, title: t.title });
      rendered.push(rec);
    });
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          topologicalOrder: rendered.map((r) => r.key),
          frontier: rendered.filter((r) => r.isImmediateFrontier).map((r) => ({ key: r.key, title: r.title })),
          tickets: rendered,
        },
        null,
        2
      )
    );
    return;
  }

  const repoInfo = args.repo
    ? { nameWithOwner: args.repo, hasIssuesEnabled: true }
    : JSON.parse(gh(['repo', 'view', '--json', 'nameWithOwner,hasIssuesEnabled']).stdout);
  if (!repoInfo.hasIssuesEnabled) throw new Error(`GitHub Issues are disabled on ${repoInfo.nameWithOwner}.`);
  const repo = repoInfo.nameWithOwner;
  const owner = repo.split('/')[0];

  for (const [name, color, desc] of BASE_LABELS) {
    gh(['label', 'create', name, '--repo', repo, '--color', color, '--description', desc, '--force']);
  }
  for (const fl of featureLabels) {
    gh(['label', 'create', fl, '--repo', repo, '--color', 'BFDADC', '--description', 'Feature capability group', '--force']);
  }

  const parentCache = new Map();
  const externalCache = new Map();
  const createdByKey = new Map();
  const createdList = [];
  let projectSyncWarning = null;
  const subIssueWarnings = [];
  const dependencyWarnings = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-tickets-'));

  try {
    for (const t of ordered) {
      const parentNum = Number(String(t.parentIssue).replace(/^#/, ''));
      if (!parentCache.has(parentNum)) {
        const pJson = JSON.parse(gh(['api', `/repos/${repo}/issues/${parentNum}`]).stdout);
        parentCache.set(parentNum, {
          number: pJson.number,
          id: pJson.id,
          title: pJson.title,
          milestoneTitle: pJson.milestone ? pJson.milestone.title : null,
        });
      }
      const parentInfo = parentCache.get(parentNum);

      const blockers = [];
      for (const rawDep of t.blockedBy || []) {
        const dep = String(rawDep).trim();
        if (createdByKey.has(dep)) {
          blockers.push(createdByKey.get(dep));
        } else {
          const extNum = Number(dep.replace(/^#/, ''));
          if (!externalCache.has(extNum)) {
            const eJson = JSON.parse(gh(['api', `/repos/${repo}/issues/${extNum}`]).stdout);
            externalCache.set(extNum, {
              number: eJson.number,
              id: eJson.id,
              title: eJson.title,
              state: eJson.state,
            });
          }
          blockers.push(externalCache.get(extNum));
        }
      }

      const openBlockers = blockers.filter((b) => b.state !== 'closed');
      const body = renderTicketBody(t, parentNum, blockers, createdByKey);
      const bodyPath = path.join(tmpDir, `${t.key}.md`);
      fs.writeFileSync(bodyPath, body, 'utf8');

      const labels = [
        `type:${t.type || 'feature'}`,
        `priority:${t.priority || 'p1'}`,
        `size:${t._size}`,
        openBlockers.length === 0 ? 'status:ready' : 'status:backlog',
        'ready-for-agent',
        ...(t.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(t.feature ? [`feature:${slugify(t.feature)}`] : []),
      ];

      const milestoneTitle = t.milestone || manifest.milestone || parentInfo.milestoneTitle;
      const createArgs = ['issue', 'create', '--repo', repo, '--title', t.title, '--body-file', bodyPath];
      for (const l of new Set(labels)) createArgs.push('--label', l);
      if (milestoneTitle) createArgs.push('--milestone', milestoneTitle);
      if (args.assign || t.assign) createArgs.push('--assignee', args.assign || t.assign);

      const url = gh(createArgs).stdout.split(/\r?\n/).pop().trim();
      const numMatch = url.match(/\/issues\/(\d+)$/);
      if (!numMatch) throw new Error(`Could not parse issue number from gh output: ${url}`);
      const number = Number(numMatch[1]);
      const issueJson = JSON.parse(gh(['api', `/repos/${repo}/issues/${number}`]).stdout);

      const subRes = gh(
        ['api', '--method', 'POST', `/repos/${repo}/issues/${parentNum}/sub_issues`, '-F', `sub_issue_id=${issueJson.id}`],
        { allowFail: true }
      );
      if (!subRes.ok) {
        subIssueWarnings.push(`#${number} -> parent #${parentNum}: ${subRes.stderr}`);
      }

      for (const b of blockers) {
        const depRes = gh(
          ['api', '--method', 'POST', `/repos/${repo}/issues/${number}/dependencies/blocked_by`, '-F', `issue_id=${b.id}`],
          { allowFail: true }
        );
        if (!depRes.ok) {
          dependencyWarnings.push(`#${number} blocked_by #${b.number}: ${depRes.stderr}`);
        }
      }

      if (args.project || manifest.project) {
        const sync = trySyncProject(owner, args.project || manifest.project, url, openBlockers.length === 0 ? 'Ready' : 'Backlog');
        if (sync.warning && !projectSyncWarning) projectSyncWarning = sync.warning;
      }

      const rec = {
        key: t.key,
        number,
        id: issueJson.id,
        parentIssue: `#${parentNum}`,
        title: t.title,
        url,
        size: t._size,
        blockedBy: blockers.map((b) => `#${b.number}`),
        isImmediateFrontier: openBlockers.length === 0,
        state: 'open',
      };
      createdByKey.set(t.key, rec);
      createdList.push(rec);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(
    JSON.stringify(
      {
        repo,
        createdCount: createdList.length,
        frontier: createdList.filter((c) => c.isImmediateFrontier),
        blocked: createdList.filter((c) => !c.isImmediateFrontier),
        subIssueWarnings,
        dependencyWarnings,
        projectSyncWarning,
      },
      null,
      2
    )
  );
}

main();
