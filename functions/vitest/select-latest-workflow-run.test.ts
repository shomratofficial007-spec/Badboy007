import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const filterPath = fileURLToPath(
  new URL("../../.github/scripts/select-latest-workflow-run.jq", import.meta.url),
);
const multiWorkflowWaiterPath = fileURLToPath(
  new URL("../../.github/scripts/wait-for-workflows.sh", import.meta.url),
);
const prApkWorkflowPath = fileURLToPath(
  new URL("../../.github/workflows/android-apk.yml", import.meta.url),
);
const freeApkWorkflowPath = fileURLToPath(
  new URL("../../.github/workflows/android-apk-free.yml", import.meta.url),
);
const codeqlWorkflowPath = fileURLToPath(
  new URL("../../.github/workflows/codeql.yml", import.meta.url),
);
const sonarCloudWorkflowPath = fileURLToPath(
  new URL("../../.github/workflows/sonarcloud.yml", import.meta.url),
);
const owaspWorkflowPath = fileURLToPath(
  new URL("../../.github/workflows/ethicalcheck.yml", import.meta.url),
);

function selectLatest(runs: Array<Record<string, unknown>>, name = "Build and Test") {
  const output = execFileSync(
    "jq",
    ["-c", "--arg", "name", name, "-f", filterPath],
    {
      input: JSON.stringify({ workflow_runs: runs }),
      encoding: "utf8",
    },
  ).trim();

  return output ? JSON.parse(output) : null;
}

describe("latest workflow run selection", () => {
  it("does not mistake an older successful attempt for a newer queued rerun", () => {
    const olderSuccess = {
      name: "Build and Test",
      run_number: 42,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      run_started_at: "2026-11-26T10:00:00Z",
      created_at: "2026-11-26T10:00:00Z",
    };
    const queuedRerun = {
      name: "Build and Test",
      run_number: 42,
      run_attempt: 2,
      status: "queued",
      conclusion: null,
      run_started_at: null,
      created_at: "2026-11-26T10:05:00Z",
    };

    expect(selectLatest([olderSuccess, queuedRerun])).toEqual(queuedRerun);
  });

  it("prefers a newer queued workflow run over an older completed success", () => {
    const olderSuccess = {
      name: "Build and Test",
      run_number: 41,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      created_at: "2026-11-26T10:00:00Z",
    };
    const newerQueued = {
      name: "Build and Test",
      run_number: 42,
      run_attempt: 1,
      status: "queued",
      conclusion: null,
      created_at: "2026-11-26T10:05:00Z",
    };

    expect(selectLatest([newerQueued, olderSuccess])).toEqual(newerQueued);
  });

  it("uses the newest attempt when a workflow run is rerun", () => {
    const firstAttempt = {
      name: "Build and Test",
      run_number: 42,
      run_attempt: 1,
      status: "completed",
      conclusion: "failure",
      created_at: "2026-11-26T10:00:00Z",
    };
    const secondAttempt = {
      name: "Build and Test",
      run_number: 42,
      run_attempt: 2,
      status: "completed",
      conclusion: "success",
      created_at: "2026-11-26T10:00:00Z",
    };

    expect(selectLatest([secondAttempt, firstAttempt])).toEqual(secondAttempt);
  });

  it("filters by exact workflow name and returns null when absent", () => {
    const unrelated = {
      name: "Mobile checks",
      run_number: 100,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      created_at: "2026-11-26T10:00:00Z",
    };

    expect(selectLatest([unrelated])).toBeNull();
  });
});



describe("multi-workflow waiter integration", () => {
  it("uses the shared latest-run selector for required and APK workflows", () => {
    const source = readFileSync(multiWorkflowWaiterPath, "utf8");
    const selectorLines = source.split("\n").filter((line) => line.includes(".github/scripts/select-latest-workflow-run.jq"));
    expect(selectorLines).toHaveLength(2);
    expect(selectorLines.every((line) => line.trim().startsWith("-f "))).toBe(true);
    expect(source).not.toContain("sort_by(.created_at)");
  });
});



describe("APK requirement scope", () => {
  it("requires the pull-request APK workflows for every ready PR", () => {
    const waiter = readFileSync(multiWorkflowWaiterPath, "utf8");
    // Ready PRs must report both APK checks regardless of changed paths.
    expect(waiter).toMatch(/else\s+android_scope=true\s+fi/);

    const prApkWorkflow = readFileSync(prApkWorkflowPath, "utf8");
    expect(prApkWorkflow).toContain("pull_request:");
    // A path filter would hide the debug APK check on non-mobile PRs.
    expect(prApkWorkflow).not.toContain("paths:");
    expect(prApkWorkflow).not.toContain("push:");

    const releaseApkWorkflow = readFileSync(freeApkWorkflowPath, "utf8");
    const releaseTrigger = releaseApkWorkflow.slice(
      releaseApkWorkflow.indexOf("  pull_request:"),
      releaseApkWorkflow.indexOf("  workflow_dispatch:"),
    );
    expect(releaseTrigger).toContain("ready_for_review");
    // Ready PRs must report the release APK check even when no mobile file changed.
    expect(releaseTrigger).not.toContain("paths:");
    expect(releaseApkWorkflow).toContain("github.event.pull_request.draft == false");
    // Main pushes still filter by path so a docs-only merge does not rebuild the APK.
    expect(releaseApkWorkflow).toContain("push:");
    expect(releaseApkWorkflow).toContain("branches: [main]");
    // PRs may build the release APK but must never publish a GitHub release.
    const publishTrigger = releaseApkWorkflow.slice(
      releaseApkWorkflow.indexOf("  publish-release:"),
    );
    expect(publishTrigger).toContain(
      "github.event_name == 'workflow_dispatch'",
    );
    expect(publishTrigger).toContain("inputs.publish_release == true");
    expect(publishTrigger).toContain("github.ref == 'refs/heads/main'");
    // A truncated NDK zip must not fail the ready-for-review release check.
    expect(releaseApkWorkflow).toContain("NDK install attempt");
    expect(releaseApkWorkflow).toContain("android-ndk-r27b-linux.zip");
    expect(releaseApkWorkflow).not.toContain('"ndk;27.1.12297006"');
  });

  it("skips the APK build for draft PRs and runs it once marked ready", () => {
    const waiter = readFileSync(multiWorkflowWaiterPath, "utf8");
    expect(waiter).toContain("pr_is_draft");
    expect(waiter).toContain("skipping the APK build requirement");
    expect(waiter).toContain("android_scope=false");

    const prApkWorkflow = readFileSync(prApkWorkflowPath, "utf8");
    expect(prApkWorkflow).toContain("ready_for_review");
    expect(prApkWorkflow).toContain("converted_to_draft");
    expect(prApkWorkflow).toContain("github.event.pull_request.draft == false");

  });

  it("ignores skipped draft runs while the PR is ready", () => {
    const waiter = readFileSync(multiWorkflowWaiterPath, "utf8");
    expect(waiter).toContain("was skipped on the draft run");
    expect(waiter).toContain("skipped draft run; waiting for the ready-for-review run");

    // The APK loop must discard a skipped draft artifact before counting it.
    const apkLoopStart = waiter.indexOf('for workflow_name in "${apk_workflows[@]}"');
    const skipIndex = waiter.indexOf("skipped draft run; waiting for the ready-for-review run");
    const foundIndex = waiter.indexOf("apk_found=$((apk_found + 1))", apkLoopStart);
    expect(apkLoopStart).toBeGreaterThan(-1);
    expect(skipIndex).toBeGreaterThan(apkLoopStart);
    expect(foundIndex).toBeGreaterThan(skipIndex);
  });

  it("documents the draft/ready CI stages in the rulebook mirrors", () => {
    const rulebooks = ["CONTRIBUTING.md", "AGENTS.md", "CLAUDE.md", "replit.md"].map((name) =>
      readFileSync(fileURLToPath(new URL(`../../${name}`, import.meta.url)), "utf8"),
    );
    for (const rulebook of rulebooks) {
      expect(rulebook).toContain("Draft PR vs Ready for review (required CI stages)");
      expect(rulebook).toContain("A draft can never be treated as Ready.");
    }
  });

  it("always reports CodeQL on PRs, and defers SonarCloud and OWASP ZAP on drafts", () => {
    const waiter = readFileSync(multiWorkflowWaiterPath, "utf8");
    expect(waiter).toContain("DRAFT_SKIP_WORKFLOW_NAMES");
    expect(waiter).toContain("deferring");

    // Analyze (java-kotlin) must exist on every PR to main, drafts included.
    // A draft gate makes the required check "not found" and blocks merge.
    const codeql = readFileSync(codeqlWorkflowPath, "utf8");
    expect(codeql).toContain("ready_for_review");
    expect(codeql).toContain("including drafts");
    expect(codeql).toContain("name: Analyze (${{ matrix.language }})");
    expect(codeql).not.toContain("github.event.pull_request.draft == false");

    for (const workflowPath of [sonarCloudWorkflowPath, owaspWorkflowPath]) {
      const workflow = readFileSync(workflowPath, "utf8");
      expect(workflow).toContain("ready_for_review");
      expect(workflow).toContain("github.event.pull_request.draft == false");
    }
  });
});
