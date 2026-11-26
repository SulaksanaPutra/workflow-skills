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
  const out = { dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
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

function topoSortSpecs(specs) {
  const byKey = new Map();
  for (const s of specs) {
    if (!s.key || !s.title) throw new Error(`Each spec requires "key" and "title". Got: ${JSON.stringify(s)}`);
    if (byKey.has(s.key)) throw new Error(`Duplicate spec key: ${s.key}`);
    byKey.set(s.key, s);
  }
  const inDeg = new Map();
  const adj = new Map();
  for (const s of specs) {
    inDeg.set(s.key, 0);
    adj.set(s.key, []);
  }
  for (const s of specs) {
    for (const dep of s.blockedBySpecs || []) {
      if (String(dep).startsWith('#') || /^\d+$/.test(String(dep))) continue;
      if (!byKey.has(dep)) throw new Error(`Spec ${s.key} references unknown blockedBySpecs key "${dep}"`);
      adj.get(dep).push(s.key);
      inDeg.set(s.key, inDeg.get(s.key) + 1);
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
  if (ordered.length !== specs.length) {
    throw new Error('Cycle detected in spec blockedBySpecs graph.');
  }
  return ordered;
}

function slugify(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function ensureMilestone(repo, milestoneCfg) {
  if (!milestoneCfg) return null;
  const title = typeof milestoneCfg === 'string' ? milestoneCfg : milestoneCfg.title;
  const description = typeof milestoneCfg === 'object' ? milestoneCfg.description || '' : '';
  if (!title) return null;

  const list = JSON.parse(gh(['api', `/repos/${repo}/milestones?state=all&per_page=100`]).stdout || '[]');
  const existing = list.find((m) => m.title === title);
  if (existing) {
    if (existing.state === 'closed') {
      gh(['api', '--method', 'PATCH', `/repos/${repo}/milestones/${existing.number}`, '-f', 'state=open']);
    }
    return { number: existing.number, title: existing.title, url: existing.html_url };
  }
  const created = JSON.parse(
    gh([
      'api',
      '--method',
      'POST',
      `/repos/${repo}/milestones`,
      '-f',
      `title=${title}`,
      '-f',
      `description=${description}`,
    ]).stdout
  );
  return { number: created.number, title: created.title, url: created.html_url };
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
    console.error('Usage: node publish-specs.mjs --manifest <path.json> [--repo owner/name] [--project N] [--assign login] [--dry-run]');
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
  const specs = topoSortSpecs(manifest.specs || []);
  if (!specs.length) throw new Error('Manifest "specs" array must contain at least 1 spec.');

  const featureLabels = new Set();
  for (const s of specs) {
    if (s.feature) featureLabels.add(`feature:${slugify(s.feature)}`);
    const rawBody = s.bodyFile ? fs.readFileSync(s.bodyFile, 'utf8') : s.body || '';
    if (!rawBody.trim()) throw new Error(`Spec ${s.key} has an empty body.`);
    s._rawBody = rawBody;
  }

  if (args.dryRun) {
    const preview = specs.map((s, idx) => {
      let body = s._rawBody;
      specs.forEach((other, j) => {
        body = body.replaceAll(`{{${other.key}}}`, `#DRY_${j + 1}`);
      });
      const hasBlockers = (s.blockedBySpecs || []).length > 0;
      const labels = [
        'type:spec',
        'ready-for-agent',
        hasBlockers ? 'status:backlog' : 'status:ready',
        `priority:${s.priority || 'p1'}`,
        ...(s.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(s.feature ? [`feature:${slugify(s.feature)}`] : []),
      ];
      return {
        key: s.key,
        simulatedNumber: idx + 1,
        title: s.title.startsWith('Spec:') ? s.title : `Spec: ${s.title}`,
        labels: [...new Set(labels)],
        blockedBySpecs: s.blockedBySpecs || [],
        bodyPreviewLines: body.split(/\r?\n/).slice(0, 8),
      };
    });
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          milestone: manifest.milestone || null,
          labelsToEnsure: [...BASE_LABELS.map(([n]) => n), ...featureLabels],
          specs: preview,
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

  const milestone = ensureMilestone(repo, manifest.milestone);
  const createdByKey = new Map();
  const createdList = [];
  let projectSyncWarning = null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-specs-'));

  try {
    for (const s of specs) {
      let body = s._rawBody;
      for (const [k, v] of createdByKey.entries()) {
        body = body.replaceAll(`{{${k}}}`, `#${v.number}`);
      }
      const blockers = [];
      for (const dep of s.blockedBySpecs || []) {
        if (createdByKey.has(dep)) {
          blockers.push(createdByKey.get(dep));
        } else {
          const num = Number(String(dep).replace(/^#/, ''));
          const info = JSON.parse(gh(['api', `/repos/${repo}/issues/${num}`]).stdout);
          blockers.push({ number: info.number, id: info.id, title: info.title, url: info.html_url });
        }
      }

      const labels = [
        'type:spec',
        'ready-for-agent',
        blockers.length > 0 ? 'status:backlog' : 'status:ready',
        `priority:${s.priority || 'p1'}`,
        ...(s.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(s.feature ? [`feature:${slugify(s.feature)}`] : []),
      ];

      const bodyPath = path.join(tmpDir, `${s.key}.md`);
      fs.writeFileSync(bodyPath, body, 'utf8');
      const title = s.title.startsWith('Spec:') ? s.title : `Spec: ${s.title}`;
      const createArgs = ['issue', 'create', '--repo', repo, '--title', title, '--body-file', bodyPath];
      for (const l of new Set(labels)) createArgs.push('--label', l);
      if (milestone) createArgs.push('--milestone', milestone.title);
      if (args.assign || s.assign) createArgs.push('--assignee', args.assign || s.assign);

      const url = gh(createArgs).stdout.split(/\r?\n/).pop().trim();
      const numMatch = url.match(/\/issues\/(\d+)$/);
      if (!numMatch) throw new Error(`Could not parse issue number from gh output: ${url}`);
      const number = Number(numMatch[1]);
      const issueJson = JSON.parse(gh(['api', `/repos/${repo}/issues/${number}`]).stdout);

      for (const b of blockers) {
        gh(
          ['api', '--method', 'POST', `/repos/${repo}/issues/${number}/dependencies/blocked_by`, '-F', `issue_id=${b.id}`],
          { allowFail: true }
        );
      }

      if (args.project || manifest.project) {
        const sync = trySyncProject(owner, args.project || manifest.project, url, blockers.length > 0 ? 'Backlog' : 'Ready');
        if (sync.warning && !projectSyncWarning) projectSyncWarning = sync.warning;
      }

      const rec = {
        key: s.key,
        number,
        id: issueJson.id,
        title,
        url,
        blockedBy: blockers.map((b) => `#${b.number}`),
      };
      createdByKey.set(s.key, rec);
      createdList.push(rec);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(
    JSON.stringify(
      {
        repo,
        milestone,
        specs: createdList,
        projectSyncWarning,
      },
      null,
      2
    )
  );
}

main();
