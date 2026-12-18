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
    // PR code must never receive production Cloudflare credentials (wrangler
    // itself receives the preview token under the CLOUDFLARE_* env names it
    // expects), and the checkout must not persist GITHUB_TOKEN for build scripts.
    expect(source).not.toContain("secrets.CLOUDFLARE_API_TOKEN");
    expect(source).not.toContain("secrets.CLOUDFLARE_ACCOUNT_ID");
    expect(source).not.toContain("secrets.CLOUDFLARE_D1_DATABASE_ID");
    expect(source).toContain("persist-credentials: false");
    const previewJob = source.slice(source.indexOf("  preview:"), source.indexOf("  cleanup:"));
    expect(previewJob).toContain("contents: read");
    expect(previewJob).toContain("pull-requests: write");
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
    // A failed update must never delete the last working preview database
    // before the new Worker has actually deployed.
    const createStep = source.slice(
      source.indexOf("Create fresh per-run preview D1 database"),
      source.indexOf("Apply preview migrations"),
    );
    expect(createStep).not.toContain('"DELETE"');
    expect(source).not.toContain("existing_uuid");
    // Revised migration files in a PR must run from scratch every time.
    expect(source).not.toContain("CLOUDFLARE_PREVIEW_D1_DATABASE_ID");
  });

  it("cleans up only the new database when a preview update fails", () => {
    const failureCleanup = source.slice(
      source.indexOf("Delete newly created preview database after failed deploy"),
      source.indexOf("Delete superseded preview databases after successful deploy"),
    );
    expect(failureCleanup).toContain("failure()");
    expect(failureCleanup).toContain("steps.preview-db.outputs.database_id != ''");
    expect(failureCleanup).toContain("steps.deploy.outcome != 'success'");
    // When migrations failed the deploy never started, so no Worker can be
    // bound to the new database: delete it directly instead of leaking it
    // behind a script-content lookup that cannot see bindings and turns a
    // 404 (absent Worker) into a generic failure.
    expect(failureCleanup).toContain("MIGRATE_OUTCOME: ${{ steps.migrate.outcome }}");
    expect(failureCleanup).toContain('if migrate_outcome != "success":');
    expect(failureCleanup).toContain("delete_database()");
    // When deploy did start, verify bindings through the settings endpoint
    // (which describes bindings) and delete only on a confirmed absent
    // Worker or absent binding; unknown results keep the database.
    expect(failureCleanup).toContain("PREVIEW_WORKER_NAME");
    expect(failureCleanup).toContain('api("GET", f"/workers/scripts/{worker_name}/settings")');
    expect(failureCleanup).toContain('"database_id", "namespace_id"');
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
    // Only this run's own older attempts (base-<run_id>-<attempt>) are
    // superseded; other runs of the same PR must never be deleted here.
    expect(superseded).toContain("superseded_re = re.compile");
    expect(superseded).toContain("if not match or row.get(\"uuid\") == keep_id:");
    expect(superseded).toContain("if database_run_id == run_id and attempt < run_attempt:");
    expect(superseded).toContain("superseded.append((name, row.get(\"uuid\")))");
  });

  it("cleans up the preview Worker and every per-PR D1 database revision via API when the PR closes", () => {
    expect(source).toContain("github.event.action == 'closed'");
    const cleanup = source.slice(source.indexOf("  cleanup:"));
    // Cleanup makes no GitHub API calls (Cloudflare API only, no checkout),
    // so it must run with an empty permission set, not contents/pull-requests.
    expect(cleanup).toContain("permissions: {}");
    expect(cleanup).not.toContain("uses: actions/github-script");
    expect(cleanup).toContain('api("DELETE", f"/workers/scripts/{worker_name}")');
    expect(cleanup).toContain('api("DELETE", f"/d1/database/{database_uuid}")');
    expect(cleanup).toContain("badboy-agent-db-pr-${{ github.event.pull_request.number }}");
    expect(cleanup).toContain('name == database_base or name.startswith(f"{database_base}-")');
    // Cleanup must not depend on checking out the PR head or pnpm install,
    // which fail after branch deletion or with a broken PR lockfile.
    expect(cleanup).not.toContain("actions/checkout");
    expect(cleanup).not.toContain("pnpm install");
    expect(cleanup).not.toContain("wrangler delete --name");
  });

  it("applies preview D1 migrations before deploy and uses the workspace-pinned wrangler", () => {
    const migrateIndex = source.indexOf(
      'wrangler d1 migrations apply "$PREVIEW_DB_NAME"',
    );
    const deployIndex = source.indexOf("wrangler deploy --config wrangler.preview.json");
    expect(migrateIndex).toBeGreaterThan(-1);
    expect(deployIndex).toBeGreaterThan(migrateIndex);
    expect(source).toContain("--remote --config wrangler.preview.json");
    expect(source).not.toContain("npx --yes --package=wrangler");
    expect(source).toContain("pnpm install --frozen-lockfile");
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

describe("release APK signing plumbing", () => {
  const source = workflow("android-apk-free.yml");

  it("activates release signing only when the keystore secrets are configured", () => {
    expect(source).toContain("secrets.ANDROID_KEYSTORE_BASE64");
    expect(source).toContain("secrets.ANDROID_KEYSTORE_PASSWORD");
    expect(source).toContain("secrets.ANDROID_KEY_ALIAS");
    expect(source).toContain("secrets.ANDROID_KEY_PASSWORD");
    expect(source).toContain("steps.signing.outputs.configured == 'true'");
    expect(source).toContain("verify --print-certs");
  });

  it("publishes the keystore path as a step output consumed by the verify step", () => {
    expect(source).toMatch(/\{\n\s+echo "keystore_path=\$KEYSTORE_PATH"\n\s+echo "configured=true"\n\s+\} >> "\$GITHUB_OUTPUT"/);
    expect(source).toContain("ANDROID_KEYSTORE_PATH: ${{ steps.signing.outputs.keystore_path }}");
  });

  it("keeps the release keystore out of the build job and inside the production-environment signing job", () => {
    const buildSection = source.slice(
      source.indexOf("  build-apk:"),
      source.indexOf("  sign-release-apk:"),
    );
    const signSection = source.slice(
      source.indexOf("  sign-release-apk:"),
      source.indexOf("  publish-release:"),
    );
    // The general CI build job must never even reference the signing secrets:
    // they belong only to production-environment secrets, which GitHub exposes
    // solely to a job that declares `environment: production`.
    expect(buildSection).not.toContain("secrets.ANDROID_KEYSTORE");
    expect(buildSection).not.toContain("Prepare release signing keystore");
    expect(signSection).toContain("environment: production");
    expect(signSection).toContain("inputs.publish_release == true");
    expect(signSection).toContain("github.ref == 'refs/heads/main'");
    expect(signSection).toContain("secrets.ANDROID_KEYSTORE_BASE64");
    expect(signSection).toContain("zipalign");
    expect(signSection).toContain('apksigner" sign');
    expect(source).toContain("needs: [build-apk, sign-release-apk]");
  });

  it("refuses to publish an APK that was not verified against the release key", () => {
    expect(source).toContain("release_signed: ${{ steps.signature.outputs.release_signed || 'false' }}");
    expect(source).toContain("if: needs.sign-release-apk.outputs.release_signed != 'true'");
    expect(source).toContain("Refusing to publish");
  });

  it("deletes the temporary keystore even when a step fails", () => {
    expect(source).toMatch(/if: always\(\)\n\s+shell: bash\n\s+run: rm -f "\$RUNNER_TEMP\/badboy-release\.keystore"/);
  });

  it("registers the release signing config plugin in app.json", () => {
    const appJson = JSON.parse(read("artifacts/mobile/app.json"));
    expect(appJson.expo.plugins).toContain("./plugins/with-android-release-signing");
  });

  it("gates publish-release behind the production environment approval rule", () => {
    const publishSection = source.slice(source.indexOf("  publish-release:"));
    expect(publishSection).toContain("environment: production");
    expect(publishSection).toContain("github.ref == 'refs/heads/main'");
  });

  it("fails closed when the previous-release signing check cannot be verified", () => {
    const compatStep = source.slice(source.indexOf("Verify in-place update signing compatibility"));
    const compatSection = compatStep.slice(0, compatStep.indexOf("Record signed release APK checksum"));
    // Previous asset is downloaded to a file path with --output (gh's -o is
    // not a release-download flag; -O/--output is), never a directory.
    expect(compatSection).toContain('--pattern \'app-release.apk\' --output "${PREVIOUS_APK}"');
    expect(source).not.toMatch(/gh release download[^\n]*\s-o\s/);
    expect(compatSection).not.toContain('"$RUNNER_TEMP/previous-apk" --clobber');
    // The most recent release that actually carries the APK is selected, and
    // lookup/download/certificate failures refuse instead of assuming compat.
    expect(compatSection).toContain("--limit 20");
    expect(compatSection).toContain("refusing to assume signing compatibility");
    expect(compatSection).not.toContain("compatible=true\" >> \"$GITHUB_OUTPUT\"\n            exit 0\n          fi\n          PREVIOUS_APK");
  });

  it("verifies the resolved release tag commit before and after publishing", () => {
    expect(source).not.toContain("targetCommitish");
    expect(source).toContain("git/ref/tags/${RELEASE_TAG}");
    expect(source).toContain("git/tags/${obj_sha}");
    expect(source).toContain('while [ "${obj_type}" = "tag" ]');
    expect(source).toContain("already points at commit");
    expect(source).toContain("VERIFIED_TAG_COMMIT");
  });

  it("publishes only the exact APK built and signed in this workflow run", () => {
    expect(source).toContain("apk_sha256: ${{ steps.apk_checksum.outputs.sha256 }}");
    expect(source).toContain("EXPECTED_SHA256: ${{ needs.sign-release-apk.outputs.apk_sha256 }}");
    expect(source).toContain("name: badboy-ai-release-signed-apk");
    expect(source).toContain(
      "Release APK checksum does not match the APK built in this workflow run.",
    );
    expect(source).toContain("Record release APK checksum");
  });

  it("includes the release signing plugin JavaScript and terminal policy tests in Sonar LCOV coverage", () => {
    const sonar = workflow("sonarcloud.yml");
    expect(sonar).toContain("--extension=.js");
    expect(sonar).toContain("--include='artifacts/mobile/plugins/**/*.js'");
    expect(sonar).toContain("functions/api/terminalCommandPolicy.test.ts");
  });
});

describe("Android wake-word hardening", () => {
  const manifest = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/AndroidManifest.xml",
  );
  const combinedState = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/CombinedServiceState.kt",
  );
  const bootReceiver = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/WakeWordBootReceiver.kt",
  );
  const module = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/BadboyWakeWordModule.kt",
  );
  const service = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/BadboyWakeWordService.kt",
  );
  const receiver = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/ServiceActionReceiver.kt",
  );
  const notificationState = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/NotificationState.kt",
  );
  const terminalControl = read(
    "artifacts/mobile/modules/badboy-wakeword/android/src/main/java/expo/modules/badboywakeword/TerminalServerControl.kt",
  );

  it("declares the notification Exit action receiver as app-private", () => {
    expect(manifest).toMatch(
      /<receiver\s+android:name="expo\.modules\.badboywakeword\.ServiceActionReceiver"[\s\S]*?android:exported="false"/,
    );
  });

  it("requests the battery optimization exemption permission used by the direct dialog", () => {
    expect(manifest).toContain('android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS');
  });

  it("mirrors wakeWordRunning into the boot-restore flag on every state save", () => {
    expect(combinedState).toMatch(
      /getSharedPreferences\(PREFS_NAME, Context\.MODE_PRIVATE\)\.edit\(\)\s*\n\s*\.putBoolean\(PREF_ENABLED, flags\.wakeWordRunning\)/,
    );
  });

  it("restores wake listening after boot only when wakeWordRunning is still true", () => {
    expect(bootReceiver).toContain("CombinedServiceState.load(context).wakeWordRunning");
    expect(bootReceiver).not.toMatch(/if \(!prefs\.getBoolean\(PREF_ENABLED, false\)\) return/);
  });

  it("clears the persisted wake state from the module stop() path", () => {
    const stopBlock = module.slice(module.indexOf('AsyncFunction("stop")'));
    expect(stopBlock).toContain("CombinedServiceState.load(context).copy(wakeWordRunning = false)");
    expect(stopBlock).toContain("CombinedServiceState.save(context, updated)");
  });

  it("restores both saved flags on task removal and sticky restarts instead of forcing wake", () => {
    expect(notificationState).toContain("fun desiredFlags(saved: CombinedFlags, action: String?)");
    expect(service).toContain("NotificationState.desiredFlags(saved,action)");
    expect(service).toContain("ACTION_RESTORE_STATE");
    expect(service).toMatch(/onTaskRemoved[\s\S]*setAction\(ACTION_RESTORE_STATE\)/);
    expect(service).not.toMatch(/onTaskRemoved[\s\S]*setAction\(ACTION_START_WAKE\)/);
  });

  it("shuts down the terminal server from notification Exit through app-local IPC without HTTP or tokens", () => {
    expect(receiver).toContain("TerminalServerControl.shutdownAsync { pendingResult.finish() }");
    expect(receiver).toContain("saved.terminalRunning && !updated.terminalRunning");
    expect(module).toContain("TerminalServerControl.shutdownAsync()");
    expect(terminalControl).toContain('EVENTS_CHANNEL = "_EVENTS_"');
    expect(terminalControl).toContain("sendMessageToNodeChannel");
    expect(terminalControl).toContain("terminal-control");
    expect(terminalControl).not.toContain("http://");
    expect(terminalControl).not.toContain("x-badboy-terminal-token");
    expect(terminalControl).not.toContain("badboy_terminal");
  });

  it("registers the Android security policy plugin for loopback cleartext and token backup exclusion", () => {
    const appJson = JSON.parse(read("artifacts/mobile/app.json"));
    expect(appJson.expo.plugins).toContain("./plugins/with-android-security-policy");
    expect(appJson.expo.android).not.toHaveProperty("usesCleartextTraffic");

    const securityPlugin = read("artifacts/mobile/plugins/with-android-security-policy.js");
    expect(securityPlugin).toContain('cleartextTrafficPermitted="false"');
    expect(securityPlugin).toContain('cleartextTrafficPermitted="true"');
    expect(securityPlugin).toContain('<domain includeSubdomains="false">localhost</domain>');
    expect(securityPlugin).toContain('<domain includeSubdomains="false">127.0.0.1</domain>');
    expect(securityPlugin).toContain("DEBUG_NETWORK_SECURITY_CONFIG_XML");
    expect(securityPlugin).toContain('path.join(variantXmlDir, "network_security_config.xml")');
    expect(securityPlugin).toContain('android:usesCleartextTraffic');
    expect(securityPlugin).toContain("@xml/network_security_config");
    expect(securityPlugin).toContain("@xml/secure_store_backup_rules");
    expect(securityPlugin).toContain("@xml/secure_store_data_extraction_rules");
    expect(securityPlugin).toContain('path="badboy_terminal.xml"');
    expect(securityPlugin).toContain("<cloud-backup>");
    expect(securityPlugin).toContain("<device-transfer>");
    expect(securityPlugin).toContain("RNNodeJsMobileModule");
  });

  it("redacts terminal command logs and disables Node logcat output in release", () => {
    const nodeTerminal = read(
      "artifacts/mobile/nodejs-assets/nodejs-project/badboy-terminal.js",
    );
    const nodePolicy = read(
      "artifacts/mobile/nodejs-assets/nodejs-project/terminal-policy.js",
    );
    const engine = read("artifacts/mobile/lib/assistant/terminalEngine.ts");
    const poller = read("artifacts/mobile/lib/assistant/terminalJobPoller.ts");

    expect(nodeTerminal).toContain("evaluateTerminalCommandPolicy");
    // Fail-closed caller: any non-allow shape or throw is a rejection, never
    // a bypass (no Promise rejection is involved anywhere in this path).
    expect(nodeTerminal).toContain("policy.allowed !== true");
    expect(nodeTerminal).not.toContain("Promise.reject");
    expect(nodeTerminal).toContain("run: [REDACTED]");
    expect(nodeTerminal).not.toContain("command.slice(0, 120)");
    expect(nodeTerminal).not.toContain("msg.slice(0, 200)");
    expect(nodeTerminal).not.toContain("req.url === '/shutdown'");
    // Graceful shutdown keeps an in-flight job response connected so the
    // poller can finalize the job, while idle keep-alive sockets close at once.
    expect(nodeTerminal).not.toContain("closeAllConnections");
    expect(nodeTerminal).toContain("closing.close(");
    expect(nodeTerminal).toContain("closeIdleConnections");
    expect(nodeTerminal).toContain("'Connection': 'close'");
    expect(nodePolicy).toContain("evaluateTerminalCommandPolicy");
    expect(engine).toContain("redirectOutputToLogcat: false");
    expect(poller).toContain("running command [REDACTED]");
    expect(poller).not.toContain("job.command.slice(0, 120)");
    expect(poller).toContain("local terminal request failed");
  });

  it("does not let a stale initial terminal snapshot overwrite a live status event", () => {
    const developerChat = read("artifacts/mobile/app/developer-chat.tsx");
    // The initial getTerminalEngineStatus() snapshot can resolve after a
    // live onTerminalStatus event (e.g. notification Exit). Only the live
    // event may apply once one has been seen; the snapshot must not
    // resurrect a stopped terminal and let the poller claim jobs on it.
    expect(developerChat).toContain("terminalStatusEventSeenRef");
    expect(developerChat).toContain("if (terminalStatusEventSeenRef.current) return;");
    expect(developerChat).toContain("terminalStatusEventSeenRef.current = true;");
    expect(developerChat).toContain("setTerminalRunning(!!status.terminalRunning)");
    expect(developerChat).not.toContain("setTerminalRunning(!status.terminalRunning)");
  });
});

describe("Android Gradle Kotlin plugin seeding for included builds", () => {
  it("patches the expo-modules-autolinking included build settings in both APK workflows", () => {
    for (const name of ["android-apk-free.yml", "android-apk.yml"]) {
      const source = workflow(name);
      expect(source).toContain(
        "Patch expo-modules-autolinking included build settings for the Kotlin plugin",
      );
      expect(source).toContain("-path '*/expo-modules-autolinking/android/expo-gradle-plugin/settings.gradle.kts'");
      expect(source).toContain("python3 .github/scripts/patch-kotlin-plugin-settings.py");
    }
  });

  it("provides a script that maps the Kotlin JVM plugin id to its Maven module", () => {
    const script = read(".github/scripts/patch-kotlin-plugin-settings.py");
    expect(script).toContain("kotlin-gradle-plugin:${requested.version}");
    expect(script).toContain("LOCAL_PLUGIN_REPO");
  });
});
