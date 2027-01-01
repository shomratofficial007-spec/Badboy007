#!/usr/bin/env node
// Blocks destructive SQL in migration files before auto-apply.
// Comments (-- line comments and /* block comments */) are ignored.
import { existsSync, readFileSync } from "node:fs";

const files = process.argv.slice(2);
const patterns = [
  ["DROP TABLE", /\bDROP\s+TABLE\b/i],
  ["DROP COLUMN", /\bDROP\s+COLUMN\b/i],
  ["ALTER TABLE ... DROP", /\bALTER\s+TABLE\b[^;]*\bDROP\b/i],
  ["DELETE FROM", /\bDELETE\s+FROM\b/i],
];

if (files.length === 0) {
  console.log("Destructive migration guard passed for: (no files)");
  process.exit(0);
}

let blocked = false;
for (const file of files) {
  if (!existsSync(file)) {
    console.log(
      `::error file=${file}::Destructive migration detected — auto-apply blocked. Owner must run Apply Production D1 Migrations manually.`
    );
    console.log(`Changed migration file is missing or deleted: ${file}`);
    blocked = true;
    continue;
  }
  const raw = readFileSync(file, "utf8");
  const sql = raw.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
  for (const [label, pattern] of patterns) {
    const match = sql.match(pattern);
    if (match) {
      console.log(
        `::error file=${file}::Destructive migration detected — auto-apply blocked. Owner must run Apply Production D1 Migrations manually.`
      );
      console.log(`Matched ${label}: ${match[0].replace(/\s+/g, " ").trim()}`);
      blocked = true;
    }
  }
}

if (blocked) {
  process.exit(1);
}
console.log(`Destructive migration guard passed for: ${files.join(", ")}`);
