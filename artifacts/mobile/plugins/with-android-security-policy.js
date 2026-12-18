const fs = require("fs");
const path = require("path");
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");

/**
 * Android release security policy for the embedded terminal engine:
 * - Cleartext HTTP is disabled globally and allowed only for loopback
 *   (localhost / 127.0.0.1) so the app-local terminal server keeps working
 *   on Android 9+ without enabling manifest-wide cleartext traffic.
 * - The `badboy_terminal` SharedPreferences file (terminal token) is excluded
 *   from Android cloud backup and device-to-device transfer.
 * - R8 keeps the nodejs-mobile bridge entry points used by reflection from
 *   TerminalServerControl so the notification Exit IPC shutdown survives
 *   minified release builds.
 */
const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">127.0.0.1</domain>
    </domain-config>
</network-security-config>
`;

// Debug builds keep Expo's existing debug manifest cleartext behavior so a
// local Metro dev server over a LAN/emulator HTTP URL still works. This
// resource only overrides the debug/debugOptimized variants; release builds
// always use the loopback-only NETWORK_SECURITY_CONFIG_XML above.
const DEBUG_NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`;

// Match expo-secure-store's resource names and extend its sharedpref backup
// rules with the terminal token exclusion (app resources override the library).
const BACKUP_RULES_PATH = "@xml/secure_store_backup_rules";
const DATA_EXTRACTION_RULES_PATH = "@xml/secure_store_data_extraction_rules";

const BACKUP_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
    <include domain="sharedpref" path="."/>
    <exclude domain="sharedpref" path="SecureStore"/>
    <exclude domain="sharedpref" path="badboy_terminal.xml"/>
</full-backup-content>
`;

const DATA_EXTRACTION_RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <include domain="sharedpref" path="."/>
        <exclude domain="sharedpref" path="SecureStore"/>
        <exclude domain="sharedpref" path="badboy_terminal.xml"/>
    </cloud-backup>
    <device-transfer>
        <include domain="sharedpref" path="."/>
        <exclude domain="sharedpref" path="SecureStore"/>
        <exclude domain="sharedpref" path="badboy_terminal.xml"/>
    </device-transfer>
</data-extraction-rules>
`;

const PROGUARD_MARKER = "// badboy-terminal-node-bridge-keep";
const PROGUARD_KEEP_RULE = `${PROGUARD_MARKER}
-keep class com.janeasystems.rn_nodejs_mobile.RNNodeJsMobileModule {
    public static com.janeasystems.rn_nodejs_mobile.RNNodeJsMobileModule _instance;
    public void sendMessageToNodeChannel(java.lang.String, java.lang.String);
    public native void sendMessageToNodeChannel(java.lang.String, java.lang.String);
}
`;

function applyManifestSecurityPolicy(manifest) {
  const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  mainApplication.$ = mainApplication.$ || {};
  mainApplication.$["android:usesCleartextTraffic"] = "false";
  mainApplication.$["android:networkSecurityConfig"] = "@xml/network_security_config";
  mainApplication.$["android:fullBackupContent"] = BACKUP_RULES_PATH;
  mainApplication.$["android:dataExtractionRules"] = DATA_EXTRACTION_RULES_PATH;
  return manifest;
}

function appendProguardKeepRules(contents) {
  if (contents.includes(PROGUARD_MARKER)) return contents;
  const separator = contents.length > 0 && !contents.endsWith("\n") ? "\n" : "";
  return `${contents}${separator}${PROGUARD_KEEP_RULE}`;
}

async function writeIfChanged(filePath, contents) {
  try {
    const existing = await fs.promises.readFile(filePath, "utf8");
    if (existing === contents) return;
  } catch {
    // File does not exist yet.
  }
  await fs.promises.writeFile(filePath, contents, "utf8");
}

module.exports = function withAndroidSecurityPolicy(config) {
  config = withAndroidManifest(config, (config) => {
    applyManifestSecurityPolicy(config.modResults);
    return config;
  });

  config = withDangerousMod(config, [
    "android",
    async (config) => {
      const projectRoot = config.modRequest.platformProjectRoot;
      const xmlDir = path.join(projectRoot, "app", "src", "main", "res", "xml");
      await fs.promises.mkdir(xmlDir, { recursive: true });
      await writeIfChanged(
        path.join(xmlDir, "network_security_config.xml"),
        NETWORK_SECURITY_CONFIG_XML
      );
      await writeIfChanged(
        path.join(xmlDir, "secure_store_backup_rules.xml"),
        BACKUP_RULES_XML
      );
      await writeIfChanged(
        path.join(xmlDir, "secure_store_data_extraction_rules.xml"),
        DATA_EXTRACTION_RULES_XML
      );
      for (const variant of ["debug", "debugOptimized"]) {
        const variantXmlDir = path.join(
          projectRoot,
          "app",
          "src",
          variant,
          "res",
          "xml"
        );
        await fs.promises.mkdir(variantXmlDir, { recursive: true });
        await writeIfChanged(
          path.join(variantXmlDir, "network_security_config.xml"),
          DEBUG_NETWORK_SECURITY_CONFIG_XML
        );
      }

      const proguardPath = path.join(projectRoot, "app", "proguard-rules.pro");
      let current = "";
      try {
        current = await fs.promises.readFile(proguardPath, "utf8");
      } catch {
        // Template may not include a proguard rules file.
      }
      await writeIfChanged(proguardPath, appendProguardKeepRules(current));
      return config;
    },
  ]);

  return config;
};

module.exports.NETWORK_SECURITY_CONFIG_XML = NETWORK_SECURITY_CONFIG_XML;
module.exports.DEBUG_NETWORK_SECURITY_CONFIG_XML = DEBUG_NETWORK_SECURITY_CONFIG_XML;
module.exports.BACKUP_RULES_XML = BACKUP_RULES_XML;
module.exports.DATA_EXTRACTION_RULES_XML = DATA_EXTRACTION_RULES_XML;
module.exports.BACKUP_RULES_PATH = BACKUP_RULES_PATH;
module.exports.DATA_EXTRACTION_RULES_PATH = DATA_EXTRACTION_RULES_PATH;
module.exports.PROGUARD_KEEP_RULE = PROGUARD_KEEP_RULE;
module.exports.applyManifestSecurityPolicy = applyManifestSecurityPolicy;
module.exports.appendProguardKeepRules = appendProguardKeepRules;
