#!/usr/bin/env node
/**
 * Generates mobile/lib/core/rbac/permissions.g.dart from the backend's Rbac.java.
 *
 * The role/permission matrix already exists twice — web/src/lib/rbac.ts and
 * backend/.../security/Rbac.java — and both files carry a comment begging whoever
 * edits one to edit the other. A third hand-maintained copy in Dart would be the
 * one that silently falls behind, and a mobile menu gated on a stale matrix shows
 * an officer a button that 403s. So the Dart copy is generated, never written.
 *
 *   node tool/gen_rbac.js          # regenerate
 *   node tool/gen_rbac.js --check  # fail if the checked-in file is stale (CI/verify)
 *
 * The server remains the authority: this matrix gates *navigation*, so a screen
 * that would 403 is never offered. It never grants anything — every endpoint is
 * still enforced by @PreAuthorize on the Java side.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const RBAC_JAVA = path.join(
  REPO, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims', 'security', 'Rbac.java');
const OUT = path.join(__dirname, '..', 'lib', 'core', 'rbac', 'permissions.g.dart');

/** Strip // line comments without eating the // inside a string literal. */
function stripLineComments(src) {
  return src.split('\n').map((line) => {
    let inStr = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '\\' && inStr) { i++; continue; }
      if (c === '"') { inStr = !inStr; continue; }
      if (!inStr && c === '/' && line[i + 1] === '/') return line.slice(0, i);
    }
    return line;
  }).join('\n');
}

function parseJava(src) {
  const clean = stripLineComments(src);

  // m.put("ROLE", perms( "a", "b" ));
  const roles = new Map();
  const re = /m\.put\(\s*"([A-Z_]+)"\s*,\s*perms\(([\s\S]*?)\)\s*\)\s*;/g;
  let match;
  while ((match = re.exec(clean)) !== null) {
    const role = match[1];
    const perms = [...match[2].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    if (perms.length === 0) throw new Error(`Role ${role} parsed with zero permissions`);
    roles.set(role, perms);
  }
  if (roles.size === 0) throw new Error('Parsed no roles from Rbac.java — did its shape change?');

  // CLEARANCE_RANK = Map.of("UNCLASSIFIED", 0, ...)
  const rankBlock = /CLEARANCE_RANK\s*=\s*Map\.of\(([\s\S]*?)\);/.exec(clean);
  if (!rankBlock) throw new Error('Could not locate CLEARANCE_RANK in Rbac.java');
  const rank = new Map();
  for (const m of rankBlock[1].matchAll(/"([A-Z_]+)"\s*,\s*(\d+)/g)) {
    rank.set(m[1], Number(m[2]));
  }
  if (rank.size === 0) throw new Error('Parsed no clearance levels from Rbac.java');

  const exemptBlock = /LOCKDOWN_EXEMPT_ROLES\s*=\s*[\s\S]*?asList\(([\s\S]*?)\)\s*;/.exec(clean);
  const exempt = exemptBlock
    ? [...exemptBlock[1].matchAll(/"([A-Z_]+)"/g)].map((m) => m[1])
    : [];

  return { roles, rank, exempt };
}

function dartStr(s) {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function render({ roles, rank, exempt }) {
  const roleEntries = [...roles.entries()].map(([role, perms]) => {
    const body = perms.map((p) => `    ${dartStr(p)},`).join('\n');
    return `  ${dartStr(role)}: <String>{\n${body}\n  },`;
  }).join('\n\n');

  const rankEntries = [...rank.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([level, n]) => `  ${dartStr(level)}: ${n},`).join('\n');

  const clearanceOrder = [...rank.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([level]) => `  ${dartStr(level)},`).join('\n');

  const exemptEntries = exempt.map((r) => `  ${dartStr(r)},`).join('\n');

  return `// GENERATED FILE — DO NOT EDIT BY HAND.
//
// Source: backend/src/main/java/rw/gov/ims/security/Rbac.java
// Regenerate: cd mobile && node tool/gen_rbac.js
// Drift check: node tool/gen_rbac.js --check
//
// This matrix gates NAVIGATION ONLY. It decides which screens the app offers, so
// that an officer is never shown a button that returns 403. It grants nothing:
// every endpoint is still enforced server-side by @PreAuthorize. If the two ever
// disagree, the server wins and the user sees an error — never extra access.

/// Permission sets per role, mirroring the backend matrix verbatim.
const Map<String, Set<String>> kPermissions = <String, Set<String>>{
${roleEntries}
};

/// Clearance ranking (higher = more access).
const Map<String, int> kClearanceRank = <String, int>{
${rankEntries}
};

/// Clearance levels in ascending order of access.
const List<String> kClearanceOrder = <String>[
${clearanceOrder}
];

/// Roles exempt from administrative lockdowns, so a lockdown can always be lifted.
const List<String> kLockdownExemptRoles = <String>[
${exemptEntries}
];
`;
}

function main() {
  const check = process.argv.includes('--check');
  const src = fs.readFileSync(RBAC_JAVA, 'utf8');
  const parsed = parseJava(src);
  const out = render(parsed);

  if (check) {
    const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : null;
    if (existing !== out) {
      console.error(
        'RBAC DRIFT: mobile/lib/core/rbac/permissions.g.dart does not match Rbac.java.\n' +
        'Run: cd mobile && node tool/gen_rbac.js');
      process.exit(1);
    }
    console.log(`RBAC in sync — ${parsed.roles.size} roles, ${parsed.rank.size} clearance levels.`);
    return;
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out, 'utf8');
  const total = new Set([...parsed.roles.values()].flat()).size;
  console.log(
    `Wrote ${path.relative(REPO, OUT)} — ${parsed.roles.size} roles, ` +
    `${total} distinct permissions, ${parsed.rank.size} clearance levels.`);
}

main();
