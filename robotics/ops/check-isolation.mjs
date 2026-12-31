#!/usr/bin/env node
// Automated M0 structural isolation check (Goal G1).
// Verifies that the existing web build cannot see robotics/, and that controller/
// and contracts/driver/ cannot import from web, sim, evaluation, or training trees.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const failures = [];

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.state') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(m?js|cjs|json|toml|yml|yaml|ts|py|sh|Dockerfile)$/i.test(entry.name) || entry.name === 'Dockerfile') {
      results.push(full);
    }
  }
  return results;
}

function rel(p) {
  return path.relative(repoRoot, p);
}

// 1. Existing web directories must never reference robotics/
for (const target of ['caretaker', 'forklift', 'src', 'deploy']) {
  for (const file of walkFiles(path.join(repoRoot, target))) {
    const content = fs.readFileSync(file, 'utf8');
    if (/\brobotics\//.test(content)) {
      failures.push(`Web tree file references robotics/: ${rel(file)}`);
    }
  }
}

const pkgJson = fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8');
if (/\brobotics\//.test(pkgJson)) {
  failures.push('Root package.json must not reference robotics/');
}

// 2. .dockerignore must start with ** and must not allowlist robotics/
const dockerignore = fs.readFileSync(path.join(repoRoot, '.dockerignore'), 'utf8');
const lines = dockerignore.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
if (lines[0] !== '**') {
  failures.push('.dockerignore must start with deny-all pattern "**"');
}
if (lines.some(l => l.startsWith('!') && l.includes('robotics'))) {
  failures.push('.dockerignore must not allowlist robotics/');
}

// 3. deploy/Dockerfile must not copy robotics/
const dockerfile = fs.readFileSync(path.join(repoRoot, 'deploy/Dockerfile'), 'utf8');
if (/robotics/i.test(dockerfile)) {
  failures.push('deploy/Dockerfile must not copy or reference robotics/');
}

// 4. controller/ and contracts/driver/ must never import from web, sim, evaluation, or training
const forbiddenImportPatterns = [
  /caretaker\//,
  /forklift\//,
  /(?:^|["'./])src\//,
  /robotics\/sim\//,
  /robotics\/evaluation\//,
  /robotics\/training\//,
  /robotics\.sim\b/,
  /robotics\.evaluation\b/,
  /robotics\.training\b/,
  /(?:\.\.\/)+sim\//,
  /(?:\.\.\/)+evaluation\//,
  /(?:\.\.\/)+training\//
];

for (const sub of ['robotics/controller', 'robotics/contracts/driver']) {
  for (const file of walkFiles(path.join(repoRoot, sub))) {
    const content = fs.readFileSync(file, 'utf8');
    const importLines = content.split(/\r?\n/).filter(l => /\b(import|export|require)\b/.test(l));
    for (const line of importLines) {
      for (const pat of forbiddenImportPatterns) {
        if (pat.test(line)) {
          failures.push(`Forbidden dependency in ${rel(file)}: ${line.trim()}`);
        }
      }
    }
  }
}

if (failures.length > 0) {
  console.error('ISOLATION CHECK FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('ISOLATION CHECK PASSED: web build, .dockerignore, Dockerfile, controller, and driver contracts are cleanly separated.');
