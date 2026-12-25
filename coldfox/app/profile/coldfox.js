// Cold Fox default preferences.
pref("toolkit.defaultChromeURI", "chrome://coldfox/content/main.xhtml");
pref("browser.dom.window.dump.enabled", true);
pref("devtools.console.stdout.chrome", true);
pref("app.update.auto", false);
pref("privacy.trackingprotection.enabled", true);
pref("toolkit.telemetry.enabled", false);
pref("datareporting.policy.dataSubmissionEnabled", false);
pref("coldfox.setup.done", false);
pref("coldfox.theme", "auto");
// Interface language ("en", "pl"); empty follows the Windows display language.
pref("coldfox.language", "");
// Tab sleeping is off until the person turns it on: a few tabs going blank is more annoying than the memory.
pref("coldfox.sleep.minutes", 0);
pref("coldfox.adblock", true);
// Spell checking: languages to check, as dictionary codes ("en-US,pl"); empty means every
// installed one. The on/off switch is the engine's layout.spellcheckDefault.
pref("coldfox.spell.languages", "");
// Ask GitHub once a day whether a newer Cold Fox has been released (Settings, About).
pref("coldfox.update.check", true);

// ---- Memory: fewer content processes and smaller caches ----
pref("dom.ipc.processCount", 2);
pref("dom.ipc.processPrelaunch.enabled", false);
pref("browser.sessionhistory.max_total_viewers", 0);
pref("browser.cache.memory.capacity", 16384);
pref("layers.gpu-process.enabled", false);
// Liquid glass needs backdrop-filter, which Gecko blocklists on some GPUs/drivers.
pref("layout.css.backdrop-filter.force-enabled", true);
pref("image.mem.surfacecache.max_size_kb", 65536);
pref("image.mem.surfacecache.min_expiration_ms", 15000);
pref("image.mem.max_decoded_image_kb", 51200);
pref("dom.ipc.keepProcessesAlive.web", 0);
pref("media.rdd-process.enabled", true);
pref("media.utility-process.enabled", true);
// Sites (Google, YouTube) sniff the user agent: look like Firefox so they serve the full site.
pref("general.useragent.compatMode.firefox", true);
pref("coldfox.sleep.maxAwake", 0);

// Saved logins are filled when the page loads and listed under the field, and only logins
// saved for that very origin are used (no other subdomain, no http login on
// https). The engine's password generator stays off: it saves without asking.
pref("signon.autofillForms", true);
pref("signon.includeOtherSubdomainsInLookup", false);
pref("signon.schemeUpgrades", false);
pref("signon.generation.enabled", false);
// The engine's test switch for the Windows sign-in prompt works in builds like this one: set to
// "pass" in about:config, saved passwords would be shown and exported without asking. Locked off.
pref("toolkit.osKeyStore.unofficialBuildOnlyLogin", "", locked);

// Block pop-ups that a page opens by itself (the toolbar icon lets the person allow them).
pref("dom.disable_open_during_load", true);

// Picture in picture, from the right-click menu or Ctrl+Shift+]. Only when asked: no button over videos,
// nothing opens by itself when you leave a tab (the engine's default for that is on).
pref("media.videocontrols.picture-in-picture.enabled", true);
pref("media.videocontrols.picture-in-picture.enable-when-switching-tabs.enabled", false);
pref("media.videocontrols.picture-in-picture.audio-toggle.enabled", true);
pref("media.videocontrols.picture-in-picture.keyboard-controls.enabled", true);

// Reader view (F9) takes long articles too; the engine's default stops at 3000 elements.
pref("reader.parse-node-limit", 0);

// ---- Security: what Firefox turns on in its own front end, so a toolkit app has to set it ----
// Content process sandbox at Firefox's Windows level (the engine's own floor is 6).
pref("security.sandbox.content.level", 9);
// Site isolation: every site gets its own content process (one per site, to save memory).
pref("fission.webContentIsolationStrategy", 1);
pref("dom.ipc.processCount.webIsolated", 1);
// Only extensions and language packs signed by Mozilla (addons.mozilla.org) can be used.
pref("xpinstall.signatures.required", true);
pref("extensions.langpacks.signatures.required", true);

// ---- Keeping extensions current: Firefox sets these in its own front end too ----
// Installed extensions are checked at addons.mozilla.org once a day and updated. The service answers
// only for Firefox's own application id (ours gets HTTP 400), so that id is written out here.
pref("extensions.update.url", "https://versioncheck.addons.mozilla.org/update/VersionCheck.php?reqVersion=%REQ_VERSION%&id=%ITEM_ID%&version=%ITEM_VERSION%&maxAppVersion=%ITEM_MAXAPPVERSION%&status=%ITEM_STATUS%&appID=%7Bec8030f7-c20a-464f-9b0e-13a3a9e97384%7D&appVersion=%APP_VERSION%&appOS=%APP_OS%&appABI=%APP_ABI%&locale=%APP_LOCALE%&currentAppVersion=%CURRENT_APP_VERSION%&updateType=%UPDATE_TYPE%&compatMode=%COMPATIBILITY_MODE%");
pref("extensions.update.background.url", "https://versioncheck-bg.addons.mozilla.org/update/VersionCheck.php?reqVersion=%REQ_VERSION%&id=%ITEM_ID%&version=%ITEM_VERSION%&maxAppVersion=%ITEM_MAXAPPVERSION%&status=%ITEM_STATUS%&appID=%7Bec8030f7-c20a-464f-9b0e-13a3a9e97384%7D&appVersion=%APP_VERSION%&appOS=%APP_OS%&appABI=%APP_ABI%&locale=%APP_LOCALE%&currentAppVersion=%CURRENT_APP_VERSION%&updateType=%UPDATE_TYPE%&compatMode=%COMPATIBILITY_MODE%");
// Cold Fox takes no system add-ons from Firefox's update server.
pref("extensions.systemAddon.update.enabled", false);
