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
    expect(source).toContain("secrets.CLOUDFLARE_PREVIEW_D1_DATABASE_ID");
    expect(source).toContain('echo "configured=false" >> "$GITHUB_OUTPUT"');
    expect(source).not.toMatch(/Cloudflare preview deploy needs repository Actions secrets/);
  });

  it("skips fork PRs and never runs for cross-repository heads", () => {
    expect(source).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  });

  it("points the preview Worker at the preview D1 database via a generated config", () => {
    expect(source).toContain("wrangler.preview.json");
    expect(source).toContain('config["d1_databases"]');
    expect(source).toContain("CLOUDFLARE_PREVIEW_D1_DATABASE_ID");
  });

  it("cleans up the preview Worker when the PR closes", () => {
    expect(source).toContain("github.event.action == 'closed'");
    expect(source).toContain("wrangler delete --name");
  });

  it("applies preview D1 migrations before deploy and uses the workspace-pinned wrangler for cleanup", () => {
    const migrateIndex = source.indexOf("wrangler d1 migrations apply badboy-agent-db");
    const deployIndex = source.indexOf("wrangler deploy --config wrangler.preview.json");
    expect(migrateIndex).toBeGreaterThan(-1);
    expect(deployIndex).toBeGreaterThan(migrateIndex);
    expect(source).toContain("--remote --config wrangler.preview.json");
    expect(source).not.toContain("npx --yes --package=wrangler");
    expect(source).toContain("pnpm install --frozen-lockfile");
    expect(source).toContain("pnpm exec wrangler delete --name");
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
    expect(source).toContain('if: steps.signing.outputs.configured == \'true\'');
    expect(source).toContain("verify --print-certs");
  });

  it("publishes the keystore path as a step output consumed by the verify step", () => {
    expect(source).toMatch(/\{\n\s+echo "keystore_path=\$KEYSTORE_PATH"\n\s+echo "configured=true"\n\s+\} >> "\$GITHUB_OUTPUT"/);
    expect(source).toContain("ANDROID_KEYSTORE_PATH: ${{ steps.signing.outputs.keystore_path }}");
  });

  it("never exposes the release keystore to pull_request or non-main builds", () => {
    expect(source).toMatch(
      /- name: Prepare release signing keystore\n\s+id: signing\n\s+if: github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/
    );
  });

  it("refuses to publish an APK that was not verified against the release key", () => {
    expect(source).toContain("release_signed: ${{ steps.signature.outputs.release_signed || 'false' }}");
    expect(source).toContain("if: needs.build-apk.outputs.release_signed != 'true'");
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
  });

  it("includes the release signing plugin JavaScript in Sonar LCOV coverage", () => {
    const sonar = workflow("sonarcloud.yml");
    expect(sonar).toContain("--extension=.js");
    expect(sonar).toContain("--include='artifacts/mobile/plugins/**/*.js'");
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

  it("shuts down the loopback terminal server from notification Exit without UI", () => {
    expect(receiver).toContain("TerminalServerControl.shutdownAsync(appContext)");
    expect(receiver).toContain("saved.terminalRunning && !updated.terminalRunning");
    expect(module).toContain("TerminalServerControl.shutdownAsync(context)");
    expect(terminalControl).toContain("http://127.0.0.1:3000/shutdown");
    expect(terminalControl).toContain("x-badboy-terminal-token");
    expect(terminalControl).toContain('getString(TOKEN_KEY, null)');
    expect(terminalControl).toContain('requestMethod = "POST"');
  });
});
