# Releasing PIToolkit desktop

How a new version gets from the code to the investigator's computer. Releases are published from the public repository `citruscybersec/pitoolkit-desktop`. Each release carries the setup file, which anyone can download, and the signed files the app's in-app updates use (see "In-app updates" below).

There are two kinds of release:

- **A test release** has a version ending in `-test.N`, such as `0.3.0-test.1`. GitHub marks it as a **Pre-release**. The owner installs it first.
- **A real release** has a plain version, such as `0.3.0`. This is the one the investigator gets.

Pushing a tag that starts with `v` is what starts a release. The workflow is `.github/workflows/release.yml`. It will not build anything until the update signing key has been set up once (see "In-app updates: one-time set-up").

## Put out a test release

Run these in the project folder. Replace `0.3.0` and the date with the real ones, and `desktop` with the branch you work on.

1. Check you are on the right branch with nothing half-done:

   ```bash
   git switch desktop
   git pull
   git status
   ```

2. Set the version. This changes it in every file that holds it (`package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`) and refuses anything that is not like `0.3.0` or `0.3.0-test.1`:

   ```bash
   node scripts/set-version.mjs 0.3.0-test.1
   ```

3. Write the changelog entry. Open `CHANGELOG.md` and add a section **above** the newest one:

   ```
   ## 0.3.0 (3 December 2026)

   ### New
   - You can now ...

   ### After updating
   - Only if there is something they must actually do.
   ```

   A test version has no section of its own. `0.3.0-test.1`, `0.3.0-test.2` and `0.3.0` all use the `0.3.0` section, so it is written once. Write for the investigator: what they can now do, what was fixed. No file names, no developer words. Leave out "After updating" unless there really is something to do.

4. Commit, tag and push. The branch goes first, then the tag:

   ```bash
   git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock CHANGELOG.md
   git commit -m "Version 0.3.0-test.1"
   git tag v0.3.0-test.1
   git push origin desktop
   git push origin v0.3.0-test.1
   ```

5. Wait for it. On GitHub open **Actions** and watch **Release Windows installer**. It takes 10 to 20 minutes. If the first step fails, the message says what to fix (the tag and the files disagree, or the changelog has no section) and nothing was built. The last step reads the published release back and checks it (see "If a release goes wrong").

6. Open the repository's **Releases** page. The new release is marked **Pre-release**, its notes are the changelog section, and the setup file `PIToolkit_0.3.0-test.1_x64-setup.exe` is attached directly (not in a zip), with `PIToolkit_0.3.0-test.1_x64-setup.exe.sig` and `latest.json` beside it. Download the setup file.

7. Try it on your own computer (see "What to check after the first start"). Install it over the version the investigator has, because that is what they will do.

## Making the tag on the GitHub website instead

If you would rather not use the command line for the tag, do every step up to and including pushing the commit, then:

1. On GitHub, open the repository, choose **Releases**, then **Draft a new release**.
2. Under **Choose a tag**, type the tag (for example `v0.3.0-test.1`) and choose **Create new tag on publish**. Set **Target** to the branch the version was committed on.
3. For a test version, tick **Set as a pre-release**. Leave the title and description empty.
4. Choose **Publish release**.

Publishing creates the tag, which starts the release workflow. The workflow finds the release you just made, attaches the setup file to it and fills in the title and notes. The release shows no setup file until the workflow finishes, about ten minutes later.

## Before a release that added a migration

Every real release carries a saved records file: a real records database as that version writes it, in `src/test/fixtures/records/`, named for its schema level (`records-0010.db`, with `records-0010.json` beside it saying what it holds). The tests open every saved file with the newer code and check that nothing was lost (`src/lib/saved-records.test.ts`, and `crates/dbfiles/tests/saved_records.rs` for the start-up check), so the upgrade the investigator's computer will make is tested before they get it.

If the release adds a file to `migrations/`, save one before you tag:

```bash
npm run fixture:records
git add src/test/fixtures/records
git commit -m "Saved records file for schema level 11"
```

Commit the two files. Never change or remake a saved file afterwards: the script refuses to replace one. The release workflow stops a real release, before building, if the file for its schema level is missing ("Check there is a saved records file for this schema"); test releases are not stopped.

## Put out a real release

The same steps, with the plain version and tag:

```bash
node scripts/set-version.mjs 0.3.0
# edit CHANGELOG.md if the 0.3.0 section needs changes
git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock CHANGELOG.md
git commit -m "Version 0.3.0"
git tag v0.3.0
git push origin desktop
git push origin v0.3.0
```

When the release appears, download the setup `.exe`, check it, and hand it to the investigator, along with the "After updating" note if the changelog has one. Only the real release is handed over; test releases are for the owner.

The setup file is not code-signed, so Windows shows "Windows protected your PC" the first time it runs. Choose **More info**, then **Run anyway**.

## If a release goes wrong

- **The workflow failed before the release was created** (the tag did not match, the signing key or a secret is missing, a test failed, the build failed): nothing was released. Fix the problem, then move the tag: `git tag -d v0.3.0`, `git push origin :refs/tags/v0.3.0`, commit the fix, and tag and push again.
- **The last step, "Check the published release", failed:** the release exists, and nothing was deleted. The step read it back from GitHub and found something that does not fit; its log has one line per check and, for the one that failed, what to do. A setup file that does not match its signature must not be handed over: delete the release and tag as below. You can run the same check by hand at any time, on any computer with Node: `node scripts/verify-release.mjs v0.3.0` (add `--files <folder>` to check files you have downloaded, for example with `gh release download v0.3.0`).
- **A release was created but is wrong:** on the **Releases** page delete the release, delete the tag as above, fix, and tag again. Do not hand the file over.
- Nothing about a release can change records on the investigator's computer. Only running the setup file does that, by hand or through "Update now" in the app.
- **A real release that must not reach anyone:** installed copies offer whatever release GitHub calls "latest". Deleting the release (or marking it as a pre-release) stops it being offered at once; the previous full release becomes "latest" again. A copy that has already installed it keeps it.

## In-app updates

The app checks for a newer version when it starts (unless the investigator turned that off in Settings, under About), and tells them with a line at the bottom left of the window, in the sidebar's status area. The line opens a box with the new version's notes only when they choose it. Nothing installs by itself: they choose **Update now**, the update downloads, and then **Close PIToolkit and install**. PIToolkit closes, the installer runs with a progress bar and no questions (it never shows the "Already Installed" page, and never offers to delete data), and PIToolkit opens again. The start-up check and the "What's new" note then do their usual work, including the offer of a backup when the new version changes how records are stored.

- **Where it looks:** `https://github.com/citruscybersec/pitoolkit-desktop/releases/latest/download/latest.json`, set in `src-tauri/tauri.conf.json` under `plugins.updater`. GitHub's "latest" is the newest release that is not a pre-release, so test versions are never offered, even though their releases carry the same files.
- **What it sends:** an ordinary web request for that file. Nothing about the investigator, their records or their computer, beyond the internet address any request carries.
- **What protects it:** every setup file is signed with a key only the owner holds. The app has the public half built in and refuses a download whose signature does not match, or whose signature was made for another version than `latest.json` announces (`requireSignedVersion`).
- **What the release adds:** the build makes `PIToolkit_<version>_x64-setup.exe.sig` beside the setup file, and `scripts/update-manifest.mjs` writes `latest.json` (the version, the changelog section as notes, the date, and for `windows-x86_64` the signature and the setup file's address in this release). All three are attached to the release.
- **Ordinary builds** (`build-windows.yml`, pull requests) make no update files and need no key: `bundle.createUpdaterArtifacts` is `false` in `tauri.conf.json`, and only the release workflow turns it on, with `--config`.
- **A build with the placeholder key** (any build before the set-up below) starts and runs normally. It can find an update but can never install one: it says so in the notice, offers the releases page to download the setup file by hand, and writes a line to the log.

### In-app updates: one-time set-up

Do this once, before the first release that should be able to update itself. Until it is done, the release workflow stops at "Check the update files can be signed" with a message that says what is missing.

1. Make the key, on your own computer, in the project folder:

   ```bash
   npx @tauri-apps/cli signer generate -w pitoolkit-updater.key
   ```

   It asks for a password: choose a long one. It writes two files: `pitoolkit-updater.key` (the private key) and `pitoolkit-updater.key.pub` (the public key). Do not commit either file; move the private key out of the project folder.

2. Keep the private key and its password in your password manager, as two separate entries. Anyone with both can publish updates that every installed copy will accept.

3. On GitHub, open the repository's **Settings**, then **Secrets and variables**, then **Actions**, and add two repository secrets:
   - `TAURI_SIGNING_PRIVATE_KEY`: the whole text of `pitoolkit-updater.key`.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password.

4. Open `pitoolkit-updater.key.pub` in a text editor and copy its one line of text into `src-tauri/tauri.conf.json`, as the value of `plugins.updater.pubkey`, in place of the text that starts `PLACEHOLDER-NOT-A-KEY`. Commit it. (The public key is not secret.) The test in `src/lib/updates.test.ts` that says the build still has the placeholder will then fail: change its expectation to `true` in the same commit.

5. Delete the copies of the key files from your computer once they are in the password manager.

The first version released after this can update itself to later versions. Copies installed before it cannot (they have the placeholder): the investigator installs that one version by hand, once, as before.

### If the key is lost or leaked

- **Lost** (the private key or its password): installed copies can no longer be updated in-app, because nothing signed with a new key will pass their check. Make a new key (steps 1 to 4), release a new version, and have the investigator install it by hand once, with the setup file. From then on in-app updates work again.
- **Leaked:** do the same at once, and delete the secrets from GitHub. Until the investigator has installed the new version by hand, a copy could be offered an update signed with the old key, but only from this repository's releases page, which only the owner can publish to.

### Try an update from start to finish

On a Windows computer that is not the investigator's, after the one-time set-up. Use two real releases (not pre-releases), because only those are served as "latest". If the repository is public, anyone could be offered them for the few minutes they exist; use version numbers you will not mind, or do this before the repository is announced.

1. Release version A (for example `0.4.0`) as in "Put out a real release". Check that the release has the setup file, the `.sig` and `latest.json`, and open `https://github.com/citruscybersec/pitoolkit-desktop/releases/latest/download/latest.json` in a browser: it must show version A.
2. Install A from its setup file. Open it, make a case, add a file to it, and close it.
3. Release version B (for example `0.4.1`), with its own changelog section. Check `latest.json` now shows B.
4. Open A. Within a few seconds of the records opening, a notice says "PIToolkit 0.4.1 is available", with B's notes. (If "What's new" opens first, close it: the check waits for it.)
5. Choose **Later**. The notice goes. In **Settings**, under About, the Updates part says B is available and offers "Show the update".
6. Choose **Check for updates**: it says B is available. Show the notice, choose **Update now**, watch the download, then choose **Close PIToolkit and install**. PIToolkit closes, a small installer window shows progress, and PIToolkit opens again.
7. Check: Settings, under About, says version B; "What's new" shows B's notes once; the case and its file are there; **Check for updates** says "up to date".
8. Turn off "Check for updates when PIToolkit starts", close and reopen: no notice and, in the log (Settings, Support, Open the log folder), the line "Update check at start is turned off".
9. To see a failure: disconnect from the internet and choose **Check for updates**: it says it could not get an answer. Nothing is shown at start in that case, only a line in the log.
10. Afterwards, delete B's release (and tag) if it should not stay, so A is "latest" again, or carry on from B.

The log lines to look for are "Update check", "Update downloaded and its signature checked" and "Update installer starting; PIToolkit will close".

## What the investigator does to install a new version

1. Save the setup file somewhere they can find it.
2. Close PIToolkit.
3. Double-click the setup file. If Windows warns that it protected the PC, choose **More info**, then **Run anyway**.
4. Click **Next** through the first screens.
5. If PIToolkit is already installed, a screen titled **Already Installed** appears. What it shows depends on the version already on the computer (see the next section). On an update, **choose "Do not uninstall"** and click **Next**.
6. Click through the rest and leave **Run PIToolkit** ticked on the last screen.

## What the installer shows when PIToolkit is already installed

Read from the Tauri installer template that this project's build uses: `crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi` and `languages/English.nsh`, at the Tauri tag `tauri-cli-v2.12.6` (the `@tauri-apps/cli` version in `package-lock.json`; its bundler crate is 2.10.6). Line numbers below are in `installer.nsi` unless the file is named. This was read from the source and has not been run on Windows.

The installer compares its own version with the `DisplayVersion` that the installed copy wrote to the registry (line 243, a semantic-version comparison). The page is only shown when a copy is already installed (lines 227 to 230); on a fresh computer it is skipped. Every page is a pair of radio buttons, and **the first one is selected when the page opens** (lines 306 to 313).

| Already installed | What the page says (`English.nsh`) | First choice (selected by default) | Second choice |
| --- | --- | --- | --- |
| **The same version** (lines 253 to 257) | "PIToolkit 0.3.0 is already installed. Select the operation you want to perform and click Next to continue." (line 3) | **Add/Reinstall components** (line 1). Installs over the top and keeps everything. | **Uninstall PIToolkit** (line 19). Runs the uninstaller, then carries on with the installation. |
| **An older version** (an update; lines 259 to 263) | "An older version of PIToolkit is installed on your system. It's recommended that you uninstall the current version before installing. Select the operation you want to perform and click Next to continue." (line 16) | **Uninstall before installing** (line 20). Runs the uninstaller, then carries on with the installation. | **Do not uninstall** (line 10). Installs over the top and keeps everything. |
| **A newer version** (a downgrade; lines 265 to 273) | "A newer version of PIToolkit is already installed! It is not recommended that you install an older version. If you really want to install this older version, it's better to uninstall the current version first. Select the operation you want to perform and click Next to continue." (line 14) | **Uninstall before installing** (line 20). | **Do not uninstall** (line 10). |

In the update case the page's second line reads "Choose how you want to install PIToolkit." (line 8); in the same-version case it reads "Choose the maintenance option to perform." (line 7).

So when updating from an older version, **the choice that is selected for the person is the uninstall one**, and the safe-looking "Do not uninstall" has to be clicked. That is how the accident happened.

What "uninstall" does here (lines 364 to 410): the installer hides itself and runs the installed copy's `uninstall.exe` and waits for it. The uninstaller opens its own window, with an "Uninstall" button and the box described below. If the person cancels that window, the installer returns to the choice page (lines 392 to 395). If the uninstall succeeds, the installer does not stop: it goes on to the remaining pages and installs the new version (line 410 is the end of the page's function, and nothing quits). So "uninstall before installing" ends with the new version installed, provided the uninstall window was not cancelled. It does not remove the case files.

### What the uninstaller does with the records

The uninstaller's confirmation window gets one extra check box, **Delete the application data** (`un.ConfirmShow`, lines 449 to 489; text in `English.nsh` line 28).

- **The box starts empty.** Nothing in the template ticks it: the only messages the template sends to the box are to set its font and to read its state (lines 481, 482 and 486), and NSIS creates a check box unticked.
- **Unticked:** the program files, shortcuts and the Windows "uninstall" entry are removed. The records are not touched.
- **Ticked:** after the program is removed, the uninstaller deletes the folders `%APPDATA%\com.pitoolkit.desktop` and `%LOCALAPPDATA%\com.pitoolkit.desktop` and everything in them (lines 913 to 929, the two `RmDir /r` lines at 927 and 928).
- **Where the records are:** the SQL plugin opens `sqlite:pitoolkit.db` in the app's config folder (`app_config_dir()`, in the plugin's `src/wrapper.rs`, `tauri-plugin-sql` 2.6.0 as pinned in `src-tauri/Cargo.lock`). On Windows that is `%APPDATA%\com.pitoolkit.desktop`, which is `{FOLDERID_RoamingAppData}\{identifier}` (`crates/tauri/src/path/desktop.rs`, `app_config_dir`). The identifier is `com.pitoolkit.desktop`. So `pitoolkit.db` is inside the first folder that the ticked box deletes: **ticking the box deletes all cases, contacts, tasks, time and invoices.**
- **Not touched either way:** the case folders and the files in them (they are wherever each case was linked), and any backup folder.
- The box is skipped in quiet modes (the `/P` and `/UPDATE` switches, lines 488 and 915 to 916), and in those modes the data is always kept.

### Can a setting in `tauri.conf.json` make an update go straight through?

No. Checked against the template and against `node_modules/@tauri-apps/cli/config.schema.json`. Everything under `bundle.windows.nsis` is: `template`, `headerImage`, `sidebarImage`, `installerIcon`, `uninstallerIcon`, `uninstallerHeaderImage`, `installMode`, `languages`, `customLanguageFiles`, `displayLanguageSelector`, `compression`, `startMenuFolder`, `installerHooks`, `minimumWebview2Version`. None of them removes or pre-answers the page at line 188.

- `bundle.windows.allowDowngrades` (default `true`) only matters for the newer-version case: when `false` the second choice is greyed out in a downgrade (lines 301 to 303) and quiet downgrades are refused (lines 558 to 588). It does not change an update.
- `installerHooks` runs macros before and after the files are copied (`NSIS_HOOK_PREINSTALL` and the like, lines 686 and 778), which is after the page.
- Only `template`, a forked copy of `installer.nsi`, could remove the page. This project does not do that: a fork has to be kept in step with every Tauri release.

The page is skipped by one thing only: the `/UPDATE` switch, which the in-app updater uses (lines 335 to 338: "In update mode, always proceeds without uninstalling"). Running the setup file as `PIToolkit_0.3.0_x64-setup.exe /UPDATE` would skip the choice, but it needs a command line, so it is not something to ask the investigator to do. It also skips recreating shortcuts (lines 982 to 989). When in-app updates exist (see below) the choice goes away for that route.

### Options for the owner

1. **Keep it as it is and give the instruction.** The changelog's "After updating" note and the steps above say: choose "Do not uninstall", and if the uninstall window appears, leave "Delete the application data" empty. This is what is in place.
2. **Reword the screen.** `bundle.windows.nsis.customLanguageFiles` takes a file of the installer's text (a copy of `English.nsh` with changed strings) and is a supported setting. It does not change what the buttons do, but it could say, for example, "Update (keeps your cases)" in place of "Do not uninstall", and "Remove the old version first" in place of "Uninstall before installing". It needs a new `.nsh` file in the repository and a Windows build to check the result, so it has not been done.
3. **In-app updates.** These replace the whole question for most updates: the updater runs the setup file with `/P /UPDATE /R`, which skips the page, keeps everything and reopens the app. See "In-app updates" above.

## What to check after the first start

Do this after installing a test release, over the previous version, before handing a real release over:

1. The app opens and the sidebar shows the new version number at the bottom. **Settings**, in the About section, shows the same number.
2. The **Cases** list still shows the cases that were there before. Open one: its details are as they were and the **Files** tab lists its files.
3. Contacts, the Today screen and the Calendar still show what they showed before.
4. Where "What's new" has been added to the app: a window shows the new version's notes once. Click **Got it**, close and reopen the app, and it does not appear again. The whole list is always available at `#/whats-new`.
5. Create a new case and add a file to it. Run a backup from Settings.
6. Close the app and open it again from the Start menu.

If anything in 1 or 2 is missing, stop. Do not uninstall. Keep the computer as it is and ask for help: the records are in `%APPDATA%\com.pitoolkit.desktop\pitoolkit.db`, and copying that file somewhere safe is a good first step.

## Not done yet: decisions that need the owner

Code signing is marked in `.github/workflows/release.yml` with the word LATER.

- **Code signing.** Needs a code-signing certificate, which costs money each year. Until then Windows shows its warning on the first run. When there is a certificate, its details go in the build step, and the certificate and password go in the repository's secrets.
- **In-app updates: the signing key.** Done. The key was set up before 0.3.0, releases since then are signed with it, and updating from inside the app was proven from 0.3.0 to 0.3.1 ("In-app updates: one-time set-up" stays as the record of how, and for anyone setting up a fork).

## How the pieces fit

| Piece | Where |
| --- | --- |
| Set the version everywhere | `scripts/set-version.mjs` |
| Check the tag against the files and the changelog | `scripts/check-release-tag.mjs` |
| Cut one version's notes out of the changelog | `scripts/release-notes.mjs` |
| The changelog, which is also the app's "What's new" | `CHANGELOG.md`, read by `scripts/lib/changelog.mjs` |
| The "What's new" window and screen | `src/features/whatsnew/` |
| Check the update signing key and secrets | `scripts/check-release-signing.mjs`, with `scripts/lib/updater.mjs` |
| Write `latest.json` | `scripts/update-manifest.mjs` |
| Check the published release: its four files, `latest.json`, the signature, "latest" | `scripts/verify-release.mjs` |
| Save a records file for the upgrade test, and the release's check that one exists | `scripts/make-records-fixture.mjs` (`npm run fixture:records`), `scripts/check-saved-records.mjs` |
| The updater's settings | `src-tauri/tauri.conf.json` (`plugins.updater`), `src-tauri/capabilities/default.json` |
| The screens' calls to the updater | `src/lib/updates.ts` |
| The update notice and Settings › About › Updates | `src/features/updates-app/` |
| The workflow | `.github/workflows/release.yml` (the checks and build are those of `build-windows.yml`) |
| Tests | `src/features/whatsnew/*.test.ts`, `src/features/updates-app/*.test.ts`, `src/lib/updates.test.ts`, `src/lib/saved-records.test.ts`, `src/test/*.test.ts` (run with `npm test`) |
