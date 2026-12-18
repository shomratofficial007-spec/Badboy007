import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const withAndroidSecurityPolicy = require("../plugins/with-android-security-policy.js");

function manifestFixture() {
  return {
    manifest: {
      $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
      application: [
        {
          $: {
            "android:name": ".MainApplication",
            "android:allowBackup": "true",
          },
        },
      ],
    },
  };
}

test("network security config disables global cleartext and permits only loopback", () => {
  const xml = withAndroidSecurityPolicy.NETWORK_SECURITY_CONFIG_XML;
  assert.match(xml, /<base-config cleartextTrafficPermitted="false" \/>/);
  assert.match(xml, /<domain-config cleartextTrafficPermitted="true">/);
  assert.match(xml, /<domain includeSubdomains="false">localhost<\/domain>/);
  assert.match(xml, /<domain includeSubdomains="false">127\.0\.0\.1<\/domain>/);
  assert.equal(xml.includes("<base-config cleartextTrafficPermitted=\"true\""), false);
  assert.equal((xml.match(/<domain-config /g) ?? []).length, 1);
});

test("backup rules exclude the terminal token prefs from backup and device transfer", () => {
  const legacy = withAndroidSecurityPolicy.BACKUP_RULES_XML;
  assert.match(legacy, /<full-backup-content>/);
  assert.match(legacy, /<include domain="sharedpref" path="\."\/>/);
  assert.match(legacy, /<exclude domain="sharedpref" path="SecureStore"\/>/);
  assert.match(legacy, /<exclude domain="sharedpref" path="badboy_terminal\.xml"\/>/);

  const modern = withAndroidSecurityPolicy.DATA_EXTRACTION_RULES_XML;
  assert.match(modern, /<cloud-backup>[\s\S]*<include domain="sharedpref" path="\."\/>[\s\S]*<exclude domain="sharedpref" path="SecureStore"\/>[\s\S]*<exclude domain="sharedpref" path="badboy_terminal\.xml"\/>[\s\S]*<\/cloud-backup>/);
  assert.match(modern, /<device-transfer>[\s\S]*<include domain="sharedpref" path="\."\/>[\s\S]*<exclude domain="sharedpref" path="SecureStore"\/>[\s\S]*<exclude domain="sharedpref" path="badboy_terminal\.xml"\/>[\s\S]*<\/device-transfer>/);
});

test("applyManifestSecurityPolicy sets loopback network config, backup rules and cleartext off", () => {
  const manifest = withAndroidSecurityPolicy.applyManifestSecurityPolicy(manifestFixture());
  const app = manifest.manifest.application[0].$;
  assert.equal(app["android:usesCleartextTraffic"], "false");
  assert.equal(app["android:networkSecurityConfig"], "@xml/network_security_config");
  assert.equal(app["android:fullBackupContent"], "@xml/secure_store_backup_rules");
  assert.equal(app["android:dataExtractionRules"], "@xml/secure_store_data_extraction_rules");
  // Existing app attributes are preserved.
  assert.equal(app["android:name"], ".MainApplication");
  assert.equal(app["android:allowBackup"], "true");
});

test("applyManifestSecurityPolicy fails when MainApplication is missing", () => {
  assert.throws(
    () => withAndroidSecurityPolicy.applyManifestSecurityPolicy({ manifest: { application: [] } }),
    /MainApplication/,
  );
});

test("appendProguardKeepRules adds the bridge keep rule once", () => {
  const once = withAndroidSecurityPolicy.appendProguardKeepRules("# existing\n-keep class Foo\n");
  assert.match(once, /# existing/);
  assert.match(once, /RNNodeJsMobileModule/);
  assert.match(once, /_instance/);
  assert.match(once, /sendMessageToNodeChannel/);
  assert.equal(withAndroidSecurityPolicy.appendProguardKeepRules(once), once);
});

test("plugin registers manifest and dangerous mods that write XML files and proguard rules", async () => {
  const config = withAndroidSecurityPolicy({ name: "badboy", slug: "badboy" });
  assert.equal(typeof config.mods?.android?.manifest, "function");
  assert.equal(typeof config.mods?.android?.dangerous, "function");

  const manifestMod = await config.mods.android.manifest({
    modRequest: {},
    modResults: manifestFixture(),
  });
  assert.equal(
    manifestMod.modResults.manifest.application[0].$["android:networkSecurityConfig"],
    "@xml/network_security_config",
  );

  const projectRoot = mkdtempSync(join(tmpdir(), "badboy-android-security-"));
  try {
    const dangerousMod = await config.mods.android.dangerous({
      modRequest: { platformProjectRoot: projectRoot },
      modResults: {},
    });
    assert.ok(dangerousMod);
    const xmlDir = join(projectRoot, "app", "src", "main", "res", "xml");
    assert.match(
      readFileSync(join(xmlDir, "network_security_config.xml"), "utf8"),
      /127\.0\.0\.1/,
    );
    assert.match(
      readFileSync(join(xmlDir, "secure_store_backup_rules.xml"), "utf8"),
      /badboy_terminal\.xml/,
    );
    assert.match(
      readFileSync(join(xmlDir, "secure_store_data_extraction_rules.xml"), "utf8"),
      /device-transfer/,
    );
    assert.match(
      readFileSync(join(projectRoot, "app", "proguard-rules.pro"), "utf8"),
      /sendMessageToNodeChannel/,
    );
    for (const variant of ["debug", "debugOptimized"]) {
      assert.match(
        readFileSync(
          join(
            projectRoot,
            "app",
            "src",
            variant,
            "res",
            "xml",
            "network_security_config.xml",
          ),
          "utf8",
        ),
        /cleartextTrafficPermitted="true"/,
      );
    }
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});
