#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function parseArgs(argv) {
  const [command = 'plan', ...rest] = argv.slice(2);
  const out = { command, parallel: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--spec') out.spec = Number(rest[++i]);
    else if (a === '--issue') out.issue = Number(rest[++i]);
    else if (a === '--repo') out.repo = rest[++i];
    else if (a === '--base') out.base = rest[++i];
    else if (a === '--branch') out.branch = rest[++i];
    else if (a === '--parent-branch') out.parentBranch = rest[++i];
    else if (a === '--worktree') out.worktree = rest[++i];
    else if (a === '--status') out.status = rest[++i];
    else if (a === '--parallel') out.parallel = true;
    else if (a === '--skip-verification-gate') out.skipVerificationGate = true;
    else if (a === '--cwd') out.cwd = rest[++i];
  }
  return out;
}

function run(bin, args, { cwd = process.cwd(), allowFail = false, input } = {}) {
  const res = spawnSync(bin, args, { cwd, encoding: 'utf8', input });
  const stdout = (res.stdout || '').trim();
  const stderr = (res.stderr || '').trim();
  if (res.status !== 0 && !allowFail) {
    throw new Error(`${bin} ${args.join(' ')} failed (${res.status}): ${stderr || stdout}`);
  }
  return { ok: res.status === 0, status: res.status, stdout, stderr };
}

function git(args, opts = {}) {
  return run('git', args, opts);
}

function gh(args, opts = {}) {
  return run('gh', args, opts);
}

function graphql(query, variables = {}, { cwd = process.cwd(), allowFail = false } = {}) {
  const res = gh(['api', 'graphql', '--input', '-'], {
    cwd,
    allowFail: true,
    input: JSON.stringify({ query, variables }),
  });
  let parsed = null;
  try {
    parsed = res.stdout ? JSON.parse(res.stdout) : null;
  } catch { }
  const errors = parsed?.errors || [];
  if ((!res.ok || errors.length > 0) && !allowFail) {
    const msg = errors.length > 0 ? errors.map((e) => e.message).join('; ') : res.stderr || res.stdout;
    throw new Error(`GitHub GraphQL error: ${msg}`);
  }
  return { ok: res.ok && errors.length === 0, data: parsed?.data || null, errors };
}

function slugify(text, maxLen = 32) {
  const clean = String(text || '')
    .replace(/^spec:\s*/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (clean.length <= maxLen) return clean || 'task';
  return clean.slice(0, maxLen).replace(/-+$/g, '') || 'task';
}

function resolveRepo(cwd, explicitRepo) {
  if (explicitRepo && explicitRepo.includes('/')) {
    const [owner, name] = explicitRepo.split('/');
    const info = gh(['repo', 'view', explicitRepo, '--json', 'defaultBranchRef'], { cwd });
    const parsed = JSON.parse(info.stdout || '{}');
    return { owner, name, defaultBranch: parsed.defaultBranchRef?.name || 'main' };
  }
  const res = gh(['repo', 'view', '--json', 'owner,name,defaultBranchRef'], { cwd });
  const parsed = JSON.parse(res.stdout || '{}');
  return {
    owner: parsed.owner?.login,
    name: parsed.name,
    defaultBranch: parsed.defaultBranchRef?.name || 'main',
  };
}

const ISSUE_FRAGMENT = `
  id
  number
  title
  body
  state
  url
  assignees(first: 10) { nodes { login } }
  labels(first: 20) { nodes { name } }
  linkedBranches(first: 10) { nodes { ref { name } } }
  blockedBy(first: 50) {
    nodes { id number title state url }
  }
  projectItems(first: 10) {
    nodes {
      id
      project {
        id
        number
        title
        url
        closed
        field(name: "Status") {
          ... on ProjectV2SingleSelectField {
            id
            options { id name }
          }
        }
      }
      fieldValueByName(name: "Status") {
        ... on ProjectV2ItemFieldSingleSelectValue {
          name
          optionId
        }
      }
    }
  }
`;

function fetchSpecDetails(owner, name, specNumber, cwd) {
  const res = graphql(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          ${ISSUE_FRAGMENT}
          subIssues(first: 50) {
            nodes {
              ${ISSUE_FRAGMENT}
            }
          }
        }
      }
    }`,
    { owner, name, number: specNumber },
    { cwd }
  );
  const spec = res.data?.repository?.issue;
  if (!spec) throw new Error(`Issue #${specNumber} not found in ${owner}/${name}.`);
  return spec;
}

function fetchSingleIssue(owner, name, issueNumber, cwd) {
  const res = graphql(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          ${ISSUE_FRAGMENT}
        }
      }
    }`,
    { owner, name, number: issueNumber },
    { cwd }
  );
  const iss = res.data?.repository?.issue;
  if (!iss) throw new Error(`Issue #${issueNumber} not found in ${owner}/${name}.`);
  return iss;
}

function discoverCandidateSpecs(owner, name, cwd) {
  const res = graphql(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        issues(states: OPEN, first: 50, orderBy: { field: CREATED_AT, direction: ASC }) {
          nodes {
            number
            title
            issueType { name }
            parent { number }
            subIssues { totalCount }
            blockedBy(first: 25) { nodes { number title state } }
          }
        }
      }
    }`,
    { owner, name },
    { cwd }
  );
  const all = res.data?.repository?.issues?.nodes || [];
  return all.filter((iss) => {
    if (!iss || iss.parent) return false;
    const tName = iss.issueType?.name?.toLowerCase() || '';
    return (iss.subIssues?.totalCount || 0) > 0 || ['spec', 'epic', 'feature'].includes(tName) || /^spec:/i.test(iss.title);
  });
}

function extractProjectBinding(issueNode) {
  const items = (issueNode.projectItems?.nodes || []).filter((n) => n?.project && !n.project.closed);
  if (items.length === 0) return null;
  const item = items[0];
  const field = item.project.field;
  return {
    itemId: item.id,
    projectId: item.project.id,
    projectNumber: item.project.number,
    projectTitle: item.project.title,
    status: item.fieldValueByName?.name || null,
    statusFieldId: field?.id || null,
    options: field?.options || [],
  };
}

function setIssueProjectStatus(owner, name, issueNumber, targetStatusName, cwd) {
  const issue = fetchSingleIssue(owner, name, issueNumber, cwd);
  const binding = extractProjectBinding(issue);
  if (!binding || !binding.statusFieldId) {
    return { updated: false, reason: 'No active GitHub Project v2 Status field bound to issue' };
  }
  const opt = binding.options.find((o) => o.name.toLowerCase() === targetStatusName.toLowerCase());
  if (!opt) {
    return {
      updated: false,
      reason: `Status option "${targetStatusName}" not found (available: ${binding.options.map((o) => o.name).join(', ')})`,
    };
  }
  if (binding.status && binding.status.toLowerCase() === opt.name.toLowerCase()) {
    return { updated: true, noop: true, status: opt.name, projectTitle: binding.projectTitle };
  }
  graphql(
    `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId,
        itemId: $itemId,
        fieldId: $fieldId,
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }`,
    {
      projectId: binding.projectId,
      itemId: binding.itemId,
      fieldId: binding.statusFieldId,
      optionId: opt.id,
    },
    { cwd }
  );
  return { updated: true, status: opt.name, projectTitle: binding.projectTitle };
}

function assignSelf(owner, name, issueNumber, cwd) {
  gh(['issue', 'edit', String(issueNumber), '--repo', `${owner}/${name}`, '--add-assignee', '@me'], { cwd });
}

function buildWavePlan(spec) {
  const openSpecBlockers = (spec.blockedBy?.nodes || []).filter((b) => b && b.state === 'OPEN');
  const subIssues = (spec.subIssues?.nodes || []).filter(Boolean);
  const subByNumber = new Map(subIssues.map((s) => [s.number, s]));
  const openSubs = subIssues.filter((s) => s.state === 'OPEN');
  const closedSubs = subIssues.filter((s) => s.state !== 'OPEN');

  const externalOpenBlockers = [];
  const remaining = new Set(openSubs.map((s) => s.number));
  const completed = new Set(closedSubs.map((s) => s.number));

  for (const sub of openSubs) {
    for (const b of sub.blockedBy?.nodes || []) {
      if (b && b.state === 'OPEN' && !subByNumber.has(b.number)) {
        externalOpenBlockers.push({ issue: sub.number, blockedBy: b.number, title: b.title, url: b.url });
      }
    }
  }

  const waves = [];
  let waveIndex = 1;
  while (remaining.size > 0) {
    const readyNow = [];
    for (const num of remaining) {
      const sub = subByNumber.get(num);
      const blockers = (sub.blockedBy?.nodes || []).filter((b) => b && b.state === 'OPEN');
      const hasUnmetInternal = blockers.some((b) => subByNumber.has(b.number) && !completed.has(b.number));
      const hasUnmetExternal = blockers.some((b) => !subByNumber.has(b.number));
      if (!hasUnmetInternal && !hasUnmetExternal) {
        readyNow.push(sub);
      }
    }

    if (readyNow.length === 0) {
      // Cycle or external open blocker preventing remaining items
      const blockedRemaining = [...remaining].map((num) => {
        const s = subByNumber.get(num);
        return {
          number: s.number,
          title: s.title,
          openBlockers: (s.blockedBy?.nodes || []).filter((b) => b && b.state === 'OPEN').map((b) => b.number),
        };
      });
      return {
        openSpecBlockers,
        externalOpenBlockers,
        unresolvedBlockedTickets: blockedRemaining,
        waves,
        completedSubIssues: closedSubs.map((s) => ({ number: s.number, title: s.title })),
      };
    }

    readyNow.sort((a, b) => a.number - b.number);
    const mode = readyNow.length === 1 ? 'sequential' : 'parallel';
    waves.push({
      wave: waveIndex++,
      mode,
      useWorktree: mode === 'parallel',
      tickets: readyNow.map((s) => {
        const existingLinked = s.linkedBranches?.nodes?.[0]?.ref?.name || null;
        const proj = extractProjectBinding(s);
        return {
          number: s.number,
          title: s.title,
          url: s.url,
          branch: existingLinked || `feat/${s.number}-${slugify(s.title)}`,
          linkedOnGitHub: Boolean(existingLinked),
          labels: (s.labels?.nodes || []).map((l) => l.name),
          projectStatus: proj?.status || null,
          blockedBy: (s.blockedBy?.nodes || []).map((b) => ({ number: b.number, state: b.state })),
        };
      }),
    });

    for (const s of readyNow) {
      remaining.delete(s.number);
      completed.add(s.number);
    }
  }

  return {
    openSpecBlockers,
    externalOpenBlockers,
    unresolvedBlockedTickets: [],
    waves,
    completedSubIssues: closedSubs.map((s) => ({ number: s.number, title: s.title })),
  };
}

function remoteBranchExists(branchName, cwd) {
  const res = git(['ls-remote', '--heads', 'origin', branchName], { cwd, allowFail: true });
  return res.ok && res.stdout.length > 0;
}

function localBranchExists(branchName, cwd) {
  const res = git(['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], { cwd, allowFail: true });
  return res.ok;
}

function ensureLinkedRemoteBranch({ owner, name, issueNumber, branchName, baseBranch, cwd }) {
  // Always ensure baseBranch exists and is up-to-date on origin before branching
  if (localBranchExists(baseBranch, cwd)) {
    git(['push', '-u', 'origin', baseBranch], { cwd, allowFail: true });
  }
  git(['fetch', 'origin', baseBranch], { cwd });

  if (!remoteBranchExists(branchName, cwd)) {
    // Create and link on GitHub BEFORE pushing so `gh issue develop` succeeds cleanly
    const devRes = gh(
      ['issue', 'develop', String(issueNumber), '--repo', `${owner}/${name}`, '--name', branchName, '--base', baseBranch],
      { cwd, allowFail: true }
    );
    if (!devRes.ok && !remoteBranchExists(branchName, cwd)) {
      // Fallback if gh issue develop fails (e.g. permissions or enterprise config): create locally off origin/base and push
      git(['branch', '-f', branchName, `origin/${baseBranch}`], { cwd });
      git(['push', '-u', 'origin', branchName], { cwd });
      git(['fetch', 'origin', branchName], { cwd });
      return { linkedViaDevelop: false, fallbackPush: true, warning: devRes.stderr || devRes.stdout };
    }
  }
  git(['fetch', 'origin', branchName], { cwd });
  return { linkedViaDevelop: true };
}

function ensureGitExclude(repoRoot, pattern) {
  const excludeFile = path.join(repoRoot, '.git', 'info', 'exclude');
  fs.mkdirSync(path.dirname(excludeFile), { recursive: true });
  const current = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
  const lines = current.split(/\r?\n/);
  if (!lines.includes(pattern)) {
    const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(excludeFile, `${current}${prefix}${pattern}\n`, 'utf8');
  }
}

const SHARED_DEP_DIRS = ['node_modules', '.venv'];

function linkSharedDepsIfPresent(repoRoot, worktreeDir) {
  const linked = [];
  for (const dirName of SHARED_DEP_DIRS) {
    const rootDep = path.join(repoRoot, dirName);
    const wtDep = path.join(worktreeDir, dirName);
    if (!fs.existsSync(rootDep) || fs.existsSync(wtDep)) continue;
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(rootDep, wtDep, type);
    linked.push(dirName);
  }
  return linked;
}

function unlinkSharedDepsSafe(worktreeDir) {
  for (const dirName of SHARED_DEP_DIRS) {
    const wtDep = path.join(worktreeDir, dirName);
    try {
      const stat = fs.lstatSync(wtDep);
      if (stat.isSymbolicLink()) {
        fs.unlinkSync(wtDep);
      }
    } catch { }
  }
}

function removeWorktreeSafe(repoRoot, relWorktree) {
  const absWt = path.resolve(repoRoot, relWorktree);
  unlinkSharedDepsSafe(absWt);
  const rmRes = git(['worktree', 'remove', '--force', absWt], { cwd: repoRoot, allowFail: true });
  if (!rmRes.ok && fs.existsSync(absWt)) {
    if (process.platform === 'win32') {
      execFileSync('cmd.exe', ['/c', 'rmdir', '/s', '/q', `\\\\?\\${absWt}`], { stdio: 'ignore' });
    } else {
      fs.rmSync(absWt, { recursive: true, force: true });
    }
  }
  git(['worktree', 'prune'], { cwd: repoRoot });
  const parentWorktreesDir = path.join(repoRoot, '.worktrees');
  if (fs.existsSync(parentWorktreesDir)) {
    try {
      const entries = fs.readdirSync(parentWorktreesDir);
      if (entries.length === 0) fs.rmdirSync(parentWorktreesDir);
    } catch { }
  }
}

function ensureCleanWorkingTree(cwd, label) {
  const status = git(['status', '--porcelain'], { cwd });
  if (status.stdout.length > 0) {
    throw new Error(`Working tree in ${label} has uncommitted changes:\n${status.stdout}`);
  }
}

function promoteUnblockedSiblingsToReady(owner, name, specNumber, cwd) {
  const spec = fetchSpecDetails(owner, name, specNumber, cwd);
  const subs = (spec.subIssues?.nodes || []).filter(Boolean);
  const subByNum = new Map(subs.map((s) => [s.number, s]));
  const promoted = [];

  for (const sub of subs) {
    if (sub.state !== 'OPEN') continue;
    const proj = extractProjectBinding(sub);
    if (!proj || proj.status !== 'Backlog') continue;
    const blockers = sub.blockedBy?.nodes || [];
    const allResolved = blockers.every((b) => {
      if (!b) return true;
      if (b.state !== 'OPEN') return true;
      const internal = subByNum.get(b.number);
      const internalProj = internal ? extractProjectBinding(internal) : null;
      return internalProj?.status === 'Done';
    });
    if (allResolved) {
      const r = setIssueProjectStatus(owner, name, sub.number, 'Ready', cwd);
      if (r.updated) promoted.push(sub.number);
    }
  }
  return promoted;
}

export function validateVerificationReceipt({ cwd, targetCwd, issueNumber, isUiTicket }) {
  const receiptPath = path.join(cwd, '.verification', `issue-${issueNumber}.json`);
  if (!fs.existsSync(receiptPath)) {
    throw new Error(
      `[VERIFICATION_GATE_BLOCKED] Missing verification receipt at .verification/issue-${issueNumber}.json. Run the blind Reviewer subagent before finish-ticket.`
    );
  }
  let receipt;
  try {
    receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  } catch (err) {
    throw new Error(`[VERIFICATION_GATE_BLOCKED] Invalid JSON in .verification/issue-${issueNumber}.json: ${err.message}`);
  }
  if (Number(receipt.issue) !== Number(issueNumber)) {
    throw new Error(`[VERIFICATION_GATE_BLOCKED] Receipt issue (${receipt.issue}) does not match #${issueNumber}.`);
  }
  if (receipt.verdict !== 'PASS') {
    throw new Error(
      `[VERIFICATION_GATE_BLOCKED] Receipt verdict for #${issueNumber} is "${receipt.verdict}" (expected "PASS").`
    );
  }
  const headSha = git(['rev-parse', 'HEAD'], { cwd: targetCwd }).stdout;
  const receiptSha = String(receipt.commitSha || '').trim();
  if (!receiptSha || receiptSha.length < 7 || (!headSha.startsWith(receiptSha) && !receiptSha.startsWith(headSha))) {
    throw new Error(
      `[VERIFICATION_GATE_BLOCKED] Receipt commitSha ("${receiptSha}") does not match ticket branch HEAD ("${headSha}"). Re-run Reviewer after latest commit.`
    );
  }
  if (receipt.checks?.diffReviewed !== true || receipt.checks?.testsPassed !== true) {
    throw new Error(
      `[VERIFICATION_GATE_BLOCKED] Receipt checks must include diffReviewed: true and testsPassed: true.`
    );
  }
  if (isUiTicket) {
    if (receipt.checks?.visualParity !== 'PASS') {
      throw new Error(
        `[VERIFICATION_GATE_BLOCKED] UI ticket #${issueNumber} requires checks.visualParity === "PASS" (got "${receipt.checks?.visualParity}").`
      );
    }
    const desktopShot = receipt.screenshots?.desktop;
    const mobileShot = receipt.screenshots?.mobile;
    if (!desktopShot || !fs.existsSync(path.resolve(cwd, desktopShot))) {
      throw new Error(
        `[VERIFICATION_GATE_BLOCKED] UI ticket #${issueNumber} missing desktop screenshot file: ${desktopShot || '(none)'}`
      );
    }
    if (!mobileShot || !fs.existsSync(path.resolve(cwd, mobileShot))) {
      throw new Error(
        `[VERIFICATION_GATE_BLOCKED] UI ticket #${issueNumber} missing mobile screenshot file: ${mobileShot || '(none)'}`
      );
    }
  }
  return receipt;
}

function main() {
  const args = parseArgs(process.argv);
  const cwd = path.resolve(args.cwd || process.cwd());
  const repo = resolveRepo(cwd, args.repo);

  if (args.command === 'plan') {
    let specNumber = args.spec;
    if (!specNumber) {
      const candidates = discoverCandidateSpecs(repo.owner, repo.name, cwd);
      const unblocked = candidates.find((c) => !(c.blockedBy?.nodes || []).some((b) => b?.state === 'OPEN'));
      if (!unblocked) {
        console.log(
          JSON.stringify(
            {
              ok: false,
              reason: candidates.length === 0 ? 'No open Spec Issues found' : 'All open Spec Issues have unresolved blockers',
              candidates,
            },
            null,
            2
          )
        );
        process.exit(1);
      }
      specNumber = unblocked.number;
    }

    const spec = fetchSpecDetails(repo.owner, repo.name, specNumber, cwd);
    const existingParentBranch = spec.linkedBranches?.nodes?.[0]?.ref?.name || null;
    const parentBranch = args.parentBranch || existingParentBranch || `feat/spec-${spec.number}-${slugify(spec.title)}`;
    const plan = buildWavePlan(spec);
    const proj = extractProjectBinding(spec);
    const isBlocked =
      plan.openSpecBlockers.length > 0 ||
      plan.externalOpenBlockers.length > 0 ||
      plan.unresolvedBlockedTickets.length > 0;

    console.log(
      JSON.stringify(
        {
          ok: !isBlocked,
          isBlocked,
          repo: `${repo.owner}/${repo.name}`,
          defaultBranch: repo.defaultBranch,
          spec: {
            number: spec.number,
            title: spec.title,
            state: spec.state,
            url: spec.url,
            parentBranch,
            linkedOnGitHub: Boolean(existingParentBranch),
            projectTitle: proj?.projectTitle || null,
            projectStatus: proj?.status || null,
          },
          ...plan,
        },
        null,
        2
      )
    );
    return;
  }

  if (args.command === 'init-spec') {
    if (!args.spec) throw new Error('--spec <number> is required for init-spec');
    ensureCleanWorkingTree(cwd, cwd);
    const spec = fetchSpecDetails(repo.owner, repo.name, args.spec, cwd);
    const openBlockers = (spec.blockedBy?.nodes || []).filter((b) => b?.state === 'OPEN');
    if (openBlockers.length > 0) {
      throw new Error(
        `Spec #${args.spec} is blocked by open issue(s): ${openBlockers.map((b) => `#${b.number} (${b.title})`).join(', ')}`
      );
    }
    const baseBranch = args.base || repo.defaultBranch;
    const existingLinked = spec.linkedBranches?.nodes?.[0]?.ref?.name || null;
    const parentBranch = args.branch || existingLinked || `feat/spec-${spec.number}-${slugify(spec.title)}`;

    const linkResult = ensureLinkedRemoteBranch({
      owner: repo.owner,
      name: repo.name,
      issueNumber: spec.number,
      branchName: parentBranch,
      baseBranch,
      cwd,
    });

    git(['checkout', '-B', parentBranch, `origin/${parentBranch}`], { cwd });
    git(['branch', `--set-upstream-to=origin/${parentBranch}`, parentBranch], { cwd, allowFail: true });
    assignSelf(repo.owner, repo.name, spec.number, cwd);
    const statusRes = setIssueProjectStatus(repo.owner, repo.name, spec.number, 'In Progress', cwd);
    ensureGitExclude(cwd, '.verification/');

    console.log(
      JSON.stringify(
        {
          ok: true,
          spec: spec.number,
          baseBranch,
          parentBranch,
          linkResult,
          projectStatus: statusRes,
        },
        null,
        2
      )
    );
    return;
  }

  if (args.command === 'start-ticket') {
    if (!args.issue || !args.parentBranch) {
      throw new Error('--issue <number> and --parent-branch <branch> are required for start-ticket');
    }
    ensureCleanWorkingTree(cwd, cwd);
    const issue = fetchSingleIssue(repo.owner, repo.name, args.issue, cwd);
    const existingLinked = issue.linkedBranches?.nodes?.[0]?.ref?.name || null;
    const ticketBranch = args.branch || existingLinked || `feat/${issue.number}-${slugify(issue.title)}`;

    const linkResult = ensureLinkedRemoteBranch({
      owner: repo.owner,
      name: repo.name,
      issueNumber: issue.number,
      branchName: ticketBranch,
      baseBranch: args.parentBranch,
      cwd,
    });

    assignSelf(repo.owner, repo.name, issue.number, cwd);
    const statusRes = setIssueProjectStatus(repo.owner, repo.name, issue.number, 'In Progress', cwd);

    ensureGitExclude(cwd, '.verification/');
    const ticketsDir = path.join(cwd, '.verification', 'tickets');
    fs.mkdirSync(ticketsDir, { recursive: true });
    const relTicketFile = `.verification/tickets/issue-${issue.number}.md`;
    const ticketContent = `# #${issue.number} — ${issue.title}\n\n${issue.body || ''}\n`;
    fs.writeFileSync(path.join(cwd, relTicketFile), ticketContent, 'utf8');
    const issueLabels = (issue.labels?.nodes || []).map((l) => l.name);
    const isUiTicket = issueLabels.includes('area:ui');

    if (args.parallel) {
      ensureGitExclude(cwd, '.worktrees/');
      const relWt = args.worktree || `.worktrees/issue-${issue.number}`;
      const absWt = path.resolve(cwd, relWt);
      if (fs.existsSync(absWt)) {
        removeWorktreeSafe(cwd, relWt);
      }
      fs.mkdirSync(path.dirname(absWt), { recursive: true });
      git(['worktree', 'add', '-B', ticketBranch, absWt, `origin/${ticketBranch}`], { cwd });
      git(['branch', `--set-upstream-to=origin/${ticketBranch}`, ticketBranch], { cwd: absWt, allowFail: true });
      const sharedDepsLinked = linkSharedDepsIfPresent(cwd, absWt);
      console.log(
        JSON.stringify(
          {
            ok: true,
            mode: 'parallel',
            issue: issue.number,
            branch: ticketBranch,
            parentBranch: args.parentBranch,
            targetDir: relWt.replace(/\\/g, '/'),
            ticketFile: relTicketFile,
            isUiTicket,
            sharedDepsLinked,
            linkResult,
            projectStatus: statusRes,
          },
          null,
          2
        )
      );
    } else {
      git(['checkout', '-B', ticketBranch, `origin/${ticketBranch}`], { cwd });
      git(['branch', `--set-upstream-to=origin/${ticketBranch}`, ticketBranch], { cwd, allowFail: true });
      console.log(
        JSON.stringify(
          {
            ok: true,
            mode: 'sequential',
            issue: issue.number,
            branch: ticketBranch,
            parentBranch: args.parentBranch,
            targetDir: '.',
            ticketFile: relTicketFile,
            isUiTicket,
            linkResult,
            projectStatus: statusRes,
          },
          null,
          2
        )
      );
    }
    return;
  }

  if (args.command === 'finish-ticket') {
    if (!args.spec || !args.issue || !args.branch || !args.parentBranch) {
      throw new Error('--spec, --issue, --branch, and --parent-branch are required for finish-ticket');
    }
    const issue = fetchSingleIssue(repo.owner, repo.name, args.issue, cwd);
    const targetCwd = args.worktree ? path.resolve(cwd, args.worktree) : cwd;

    if (!args.skipVerificationGate) {
      const isUiTicket = (issue.labels?.nodes || []).some((l) => l.name === 'area:ui');
      validateVerificationReceipt({
        cwd,
        targetCwd,
        issueNumber: args.issue,
        isUiTicket,
      });
    }

    if (args.worktree) {
      const absWt = path.resolve(cwd, args.worktree);
      if (fs.existsSync(absWt)) {
        unlinkSharedDepsSafe(absWt);
        ensureCleanWorkingTree(absWt, args.worktree);
        git(['push', '-u', 'origin', args.branch], { cwd: absWt });
        removeWorktreeSafe(cwd, args.worktree);
      }
    } else {
      ensureCleanWorkingTree(cwd, cwd);
      git(['push', '-u', 'origin', args.branch], { cwd });
    }

    ensureCleanWorkingTree(cwd, cwd);
    git(['fetch', 'origin', args.parentBranch, args.branch], { cwd });
    git(['checkout', args.parentBranch], { cwd });
    git(['pull', '--ff-only', 'origin', args.parentBranch], { cwd, allowFail: true });

    const mergeMsg = `merge(#${args.spec}): integrate #${args.issue} ${issue.title}`;
    const mergeRes = git(['merge', '--no-ff', `origin/${args.branch}`, '-m', mergeMsg], { cwd, allowFail: true });
    if (!mergeRes.ok) {
      git(['merge', '--abort'], { cwd, allowFail: true });
      throw new Error(`[MERGE_CONFLICT] Merging ${args.branch} into ${args.parentBranch} conflicted:\n${mergeRes.stderr || mergeRes.stdout}`);
    }

    git(['push', 'origin', args.parentBranch], { cwd });
    const headSha = git(['rev-parse', '--short', 'HEAD'], { cwd }).stdout;
    const statusRes = setIssueProjectStatus(repo.owner, repo.name, args.issue, 'Done', cwd);
    const promotedReady = promoteUnblockedSiblingsToReady(repo.owner, repo.name, args.spec, cwd);

    console.log(
      JSON.stringify(
        {
          ok: true,
          spec: args.spec,
          issue: args.issue,
          mergedBranch: args.branch,
          parentBranch: args.parentBranch,
          mergeCommit: headSha,
          projectStatus: statusRes,
          promotedToReady: promotedReady,
        },
        null,
        2
      )
    );
    return;
  }

  if (args.command === 'ready-for-pr') {
    if (!args.spec || !args.parentBranch) {
      throw new Error('--spec and --parent-branch are required for ready-for-pr');
    }
    ensureCleanWorkingTree(cwd, cwd);
    const wtList = git(['worktree', 'list', '--porcelain'], { cwd }).stdout;
    const worktreeCount = wtList.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).length;
    if (worktreeCount > 1) {
      throw new Error(`Expected exactly 1 active worktree before PR gate, found ${worktreeCount}:\n${wtList}`);
    }
    git(['checkout', args.parentBranch], { cwd });
    git(['push', '-u', 'origin', args.parentBranch], { cwd });
    const headSha = git(['rev-parse', '--short', 'HEAD'], { cwd }).stdout;
    const statusRes = setIssueProjectStatus(repo.owner, repo.name, args.spec, 'In Review', cwd);

    const verificationDir = path.join(cwd, '.verification');
    const receipts = [];
    if (fs.existsSync(verificationDir)) {
      for (const file of fs.readdirSync(verificationDir).filter((f) => /^issue-\d+\.json$/.test(f)).sort()) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(verificationDir, file), 'utf8'));
          receipts.push({
            issue: parsed.issue,
            verdict: parsed.verdict,
            commitSha: parsed.commitSha,
            screenshots: parsed.screenshots || null,
          });
        } catch { }
      }
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          spec: args.spec,
          parentBranch: args.parentBranch,
          baseBranch: args.base || repo.defaultBranch,
          headCommit: headSha,
          worktreesClean: true,
          projectStatus: statusRes,
          verificationReceipts: receipts,
          nextAction: 'PRESENT_CONTACT_SHEET_AND_STOP_FOR_USER_APPROVAL_BEFORE_PR_TO_MAIN',
        },
        null,
        2
      )
    );
    return;
  }

  if (args.command === 'set-status') {
    if (!args.issue || !args.status) {
      throw new Error('--issue <number> and --status <StatusName> are required for set-status');
    }
    const statusRes = setIssueProjectStatus(repo.owner, repo.name, args.issue, args.status, cwd);
    console.log(JSON.stringify({ ok: statusRes.updated, issue: args.issue, ...statusRes }, null, 2));
    return;
  }

  throw new Error(`Unknown command "${args.command}". Expected: plan | init-spec | start-ticket | finish-ticket | ready-for-pr | set-status`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err.message || String(err) }, null, 2));
    process.exit(1);
  }
}
