import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = (relativePath: string) =>
  fileURLToPath(new URL("../../" + relativePath, import.meta.url));

const read = (relativePath: string) => readFileSync(root(relativePath), "utf8");

const workflow = (name: string) => read(".github/workflows/" + name);

const workflowNames = readdirSync(root(".github/workflows")).filter((name) =>
  name.endsWith(".yml"),
);

const productionD1Id = "be5648fd-cbb2-487c-8d99-6a0f8c72cf46";

describe("PR preview isolation", () => {
  const source = workflow("cloudflare-pr-preview.yml");

  it("never references production Cloudflare secrets or the production D1 database", () => {
    expect(source).not.toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(source).not.toContain("secrets.CLOUDFLARE_ACCOUNT_ID");
    expect(source).not.toContain("secrets.CLOUDFLARE_D1_DATABASE_ID");
    expect(source).not.toContain(productionD1Id);
  });

  it("uses preview-only credentials and skips cleanly when they are not configured", () => {
    expect(source).toContain("secrets.CLOUDFLARE_PREVIEW_API_TOKEN");
    expect(source).toContain("secrets.CLOUDFLARE_PREVIEW_ACCOUNT_ID");
    expect(source).not.toContain("secrets.CLOUDFLARE_PREVIEW_D1_DATABASE_ID");
    expect(source).toContain('echo "configured=false" >> "$GITHUB_OUTPUT"');
    expect(source).not.toMatch(/Cloudflare preview deploy needs repository Actions secrets/);
    expect(source).not.toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(source).not.toContain("secrets.CLOUDFLARE_ACCOUNT_ID");
    expect(source).not.toContain("secrets.CLOUDFLARE_D1_DATABASE_ID");
    expect(source).toContain("persist-credentials: false");
    const previewJob = source.slice(
      source.indexOf("  deploy-preview:"),
      source.indexOf("  publish-preview-link:"),
    );
    expect(previewJob).toContain("contents: read");
    expect(previewJob).not.toContain("pull-requests: write");
    const publishJob = source.slice(
      source.indexOf("  publish-preview-link:"),
      source.indexOf("  cleanup:"),
    );
    expect(publishJob).toContain("pull-requests: write");
  });

  it("skips fork PRs and never runs for cross-repository heads", () => {
    expect(source).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  });

  it("provisions a fresh per-run D1 database and points the preview Worker at it", () => {
    expect(source).toContain("wrangler.preview.json");
    expect(source).toContain(
      "badboy-agent-db-pr-${{ github.event.pull_request.number }}-${{ github.run_id }}-${{ github.run_attempt }}",
    );
    expect(source).toContain("badboy-vs-versel-ai-pr-${{ github.event.pull_request.number }}");
    expect(source).toContain('api("POST", "/d1/database", {"name": database_name})');
    expect(source).toContain('"database_id": preview_database_id');
    expect(source).toContain('"database_name": database_name');
    const createStep = source.slice(
      source.indexOf("Create fresh per-run preview D1 database"),
      source.indexOf("Apply preview migrations"),
    );
    expect(createStep).not.toContain('"DELETE"');
    expect(source).not.toContain("existing_uuid");
    expect(source).not.toContain("CLOUDFLARE_PREVIEW_D1_DATABASE_ID");
  });

  it("cleans up only the new database when a preview update fails", () => {
    const failureCleanup = source.slice(
      source.indexOf("Delete newly created preview database after failed or cancelled deploy"),
      source.indexOf("Delete superseded preview databases after successful deploy"),
    );
    expect(failureCleanup).toContain("always()");
    expect(failureCleanup).toContain("steps.preview-db.outputs.database_id != ''");
    expect(failureCleanup).toContain("steps.deploy.outcome != 'success'");
    expect(failureCleanup).toContain("MIGRATE_OUTCOME: ${{ steps.migrate.outcome }}");
    expect(failureCleanup).toContain('if migrate_outcome != "success":');
    expect(failureCleanup).toContain("delete_database()");
    expect(failureCleanup).toContain("PREVIEW_WORKER_NAME");
    expect(failureCleanup).toContain('api("GET", f"/workers/scripts/{worker_name}/settings")');
    expect(failureCleanup).toContain('"database_id", "namespace_id", "id"');
    expect(failureCleanup).toContain("Keeping failed preview database");
    expect(failureCleanup).toContain('api("DELETE", f"/d1/database/{database_id}")');
    expect(failureCleanup).not.toContain("PREVIEW_DB_BASE");
  });

  it("deletes superseded preview databases only after the new Worker deployed", () => {
    const deployIndex = source.indexOf(
      "pnpm exec wrangler deploy --config wrangler.preview.json",
    );
    const supersededIndex = source.indexOf(
      "Delete superseded preview databases after successful deploy",
    );
    expect(deployIndex).toBeGreaterThan(-1);
    expect(supersededIndex).toBeGreaterThan(deployIndex);
    const superseded = source.slice(
      supersededIndex,
      source.indexOf("Publish Badboy test link on PR"),
    );
    expect(superseded).toContain("always()");
    expect(superseded).toContain("steps.deploy.outcome == 'success'");
    expect(superseded).toContain("per_pr_re = re.compile");
    expect(superseded).toContain("if not match or row.get(\"uuid\") == keep_id:");
    expect(superseded).toContain("superseded.append((name, row.get(\"uuid\")))");
    expect(superseded).not.toContain("database_run_id == run_id");
  });

  it("cleans up the preview Worker and every per-PR D1 database revision via API when the PR closes", () => {
    expect(source).toContain("github.event.action == 'closed'");
    const cleanup = source.slice(source.indexOf("  cleanup:"));
    expect(cleanup).toContain('api("DELETE", f"/workers/scripts/{worker_name}")');
    expect(cleanup).toContain('api("DELETE", f"/d1/database/{database_uuid}")');
    expect(cleanup).toContain("badboy-agent-db-pr-${{ github.event.pull_request.number }}");
  });

  it("skips redeploying the same revision and stale re-runs that would strand preview data", () => {
    // Revision is the exact head SHA checkout fetches, while a repeated
    // approval event for the serving revision is a no-op.
    expect(source).toContain("PREVIEW_REVISION: ${{ github.event.pull_request.head.sha }}");
    expect(source).toContain('"PREVIEW_REVISION": os.environ["PREVIEW_REVISION"]');
    expect(source).toContain("steps.active-revision.outputs.already_deployed != 'true'");
    // Stale-run guard: the active run_id is stored with the deploy; a
    // re-run of an older run must not overwrite a newer preview.
    expect(source).toContain('"PREVIEW_RUN_ID": os.environ["PREVIEW_RUN_ID"]');
    expect(source).toContain("served_run_id > run_id");
    expect(source).toContain("served == revision or served_run_id > run_id");
  });

  it("runs approval from the base branch and re-checks labels fresh, failing closed on revision-read errors", () => {
    // pull_request_target: the workflow (incl. verify-approval) comes from
    // base, so a PR author cannot mint approval by editing the workflow.
    expect(source).toContain("pull_request_target:");
    expect(source).not.toMatch(/^ {2}pull_request:$/m);
    expect(source).toContain("ref: ${{ github.event.pull_request.head.sha }}");
    expect(source).toContain("path: pr");
    // Revoked labels must be honored even on re-runs replaying old payloads.
    expect(source).toContain("github.rest.pulls.get");
    expect(source).not.toContain("(context.payload.pull_request.labels || [])");
    // A non-404 error reading the active revision must fail the step, not
    // fall through to provisioning (and deleting) a fresh database.
    expect(source).toContain("if error.code != 404:\n                  raise");
    // The already-serving path has no checkout, so the URL step must run
    // from the workspace root and read the deploy log by its pr/ path.
    expect(source).toContain("pr/deploy.log");
    expect(source).not.toContain("cache: pnpm");
  });

  it("applies preview D1 migrations before deploy and uses the workspace-pinned wrangler", () => {
    const migrateIndex = source.indexOf(
      'pnpm exec wrangler d1 migrations apply "$PREVIEW_DB_NAME"',
    );
    const deployIndex = source.indexOf("pnpm exec wrangler deploy --config wrangler.preview.json");
    expect(migrateIndex).toBeGreaterThan(-1);
    expect(deployIndex).toBeGreaterThan(migrateIndex);
    expect(source).toContain("--remote --config wrangler.preview.json");
    // Run the lockfile-pinned workspace binary: npx --yes would resolve
    // Wrangler's transitive deps outside the lockfile, pnpm overrides and the
    // minimumReleaseAge gate.
    expect(source).not.toContain("npx --yes wrangler@");
    expect(source).not.toContain("npx wrangler");
    expect(source).toContain("pnpm install --frozen-lockfile");
    expect(source).toContain("Delete newly created preview database after failed or cancelled deploy");
    expect(source).toContain("Reclaim orphaned preview databases from cancelled runs");
  });
});

describe("production deploy approval gate", () => {
  const source = workflow("deploy-cloudflare.yml");

  it("is manual-only and no longer auto-deploys on push to main", () => {
    expect(source).not.toMatch(/^ {2}push:/m);
    expect(source).toMatch(/^on:\s*\n\s+workflow_dispatch:/m);
  });

  it("targets the production environment and refuses non-main refs", () => {
    expect(source).toContain("environment: production");
    expect(source).toContain("refs/heads/main");
  });

  it("runs Worker and API tests before deploying", () => {
    expect(source.indexOf("Run Worker tests")).toBeGreaterThan(-1);
    expect(source.indexOf("Run API and logic tests")).toBeGreaterThan(-1);
    expect(source.indexOf("Run Worker tests")).toBeLessThan(
      source.lastIndexOf("Deploy to Cloudflare Workers"),
    );
    expect(source.indexOf("Run API and logic tests")).toBeLessThan(
      source.lastIndexOf("Deploy to Cloudflare Workers"),
    );
  });
});

describe("legacy maintenance workflows removed", () => {
  it("removes the auto-push provider rewriter and the duplicate legacy Sonar scan", () => {
    expect(existsSync(root(".github/workflows/auto-enforce-groq.yml"))).toBe(false);
    expect(existsSync(root(".github/workflows/sonar.yml"))).toBe(false);
  });
});

describe("workflow action pinning", () => {
  it.each(workflowNames)("%s pins every action to an immutable commit SHA", (name) => {
    const lines = workflow(name)
      .split("\n")
      .filter((line) => /^\s*(?:-\s*)?uses:/.test(line));
    for (const line of lines) {
      const ref = line.trim().replace(/^-\s*/, "").replace(/^uses:\s*/, "").split(/\s+#/)[0].trim();
      if (ref.startsWith("docker://")) {
        expect(ref).toMatch(/@sha256:[0-9a-f]{64}$/);
        continue;
      }
      expect(ref, `${name}: ${line}`).toMatch(/@[0-9a-f]{40}$/);
      expect(line, `${name}: ${line}`).toMatch(/# v?\d/);
    }
  });
});

describe("required check reporting", () => {
  it("mobile-checks reports on every pull request without a path filter", () => {
    const source = workflow("mobile-checks.yml");
    const pullRequestSection = source.slice(
      source.indexOf("  pull_request:"),
      source.indexOf("  push:"),
    );
    expect(pullRequestSection.length).toBeGreaterThan(0);
    expect(pullRequestSection).not.toContain("paths:");
  });
});

describe("static analysis hardening", () => {
  it("Semgrep fails the job when findings are reported", () => {
    const source = workflow("semgrep.yml");
    const scanStep = source.slice(source.indexOf("semgrep scan"));
    expect(scanStep).toMatch(/--error/);
    expect(source).toContain("if: always()");
  });

  it("Detekt analyzes both Android Kotlin modules", () => {
    const source = workflow("detekt.yml");
    expect(source).toContain("artifacts/mobile/modules/badboy-wakeword/android/src/main/java");
    expect(source).toContain("artifacts/mobile/modules/badboy-device/android/src/main/java");
  });
});
