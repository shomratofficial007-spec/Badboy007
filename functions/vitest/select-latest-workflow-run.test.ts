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
const requiredValidationPath = fileURLToPath(
  new URL("../../.github/workflows/required-validation.yml", import.meta.url),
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



describe("APK workflow path scope", () => {
  it("scopes the gate to the pull-request APK workflow", () => {
    const waiter = readFileSync(multiWorkflowWaiterPath, "utf8");
    const scopeMatch = waiter.match(/if grep -Eq '([^']+)' <<< "\$\{changed_files\}"; then\s+android_scope=true/s);
    expect(scopeMatch?.[1]).toContain("artifacts/mobile/");
    expect(scopeMatch?.[1]).toContain("\\.github/workflows/android-apk\\.yml$");
    // android-apk-free.yml no longer runs on pull requests, so backend-only
    // paths must not make the gate wait for an APK run that never triggers.
    expect(scopeMatch?.[1]).not.toContain("functions/");
    expect(scopeMatch?.[1]).not.toContain("wrangler\\.json$");

    const prApkWorkflow = readFileSync(prApkWorkflowPath, "utf8");
    expect(prApkWorkflow).toContain("pull_request:");
    expect(prApkWorkflow).toContain('"artifacts/mobile/**"');
    expect(prApkWorkflow).not.toContain("push:");

    const releaseApkWorkflow = readFileSync(freeApkWorkflowPath, "utf8");
    expect(releaseApkWorkflow).toContain("pull_request:");
    expect(releaseApkWorkflow).toContain("ready_for_review");
    expect(releaseApkWorkflow).toContain("github.event.pull_request.draft == false");
    expect(releaseApkWorkflow).toContain("push:");
    expect(releaseApkWorkflow).toContain("branches: [main]");
    // PRs may build the release APK but must never publish a GitHub release.
    expect(releaseApkWorkflow).toContain(
      "if: github.event_name == 'workflow_dispatch' && inputs.publish_release == true",
    );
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

    const requiredValidation = readFileSync(requiredValidationPath, "utf8");
    expect(requiredValidation).toContain("ready_for_review");
    expect(requiredValidation).toContain("converted_to_draft");
  });

  it("defers CodeQL, SonarCloud, and OWASP ZAP on drafts and runs them on ready", () => {
    const waiter = readFileSync(multiWorkflowWaiterPath, "utf8");
    expect(waiter).toContain("DRAFT_SKIP_WORKFLOW_NAMES");
    expect(waiter).toContain("deferring");

    const requiredValidation = readFileSync(requiredValidationPath, "utf8");
    expect(requiredValidation).toContain("DRAFT_SKIP_WORKFLOW_NAMES");
    expect(requiredValidation).toContain("CodeQL Advanced;SonarCloud Coverage Analysis;OWASP ZAP Baseline");

    for (const workflowPath of [codeqlWorkflowPath, sonarCloudWorkflowPath, owaspWorkflowPath]) {
      const workflow = readFileSync(workflowPath, "utf8");
      expect(workflow).toContain("ready_for_review");
      expect(workflow).toContain("github.event.pull_request.draft == false");
    }
  });
});
