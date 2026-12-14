# Releasing Tinkr

A maintainer's guide to publishing a release. It is a file in the repository only: the
installers bundle the built page and the sidecar (`electron/electron-builder.yml`), never
`docs/`, so this doesn't ship with the app. `CLAUDE.md` has the short version for agents.

## The rules

- A version number means a **published GitHub release**. The version being worked on is the
  one right after the latest release (`gh release list`): the next minor number if it adds
  features (3.1.x → 3.2.0), the next patch number if it only fixes things (3.1.1 → 3.1.2).
- However many branches or sessions go into a release, they share that one number. Never
  raise it for a branch, a feature or a test build.
- Publish only when the author says so.

## Before the release

1. **Set the version** in four files, together: `package.json`, `src-tauri/tauri.conf.json`,
   `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock` (the `name = "tinkr"` entry).
   `test/version.test.ts` fails if they disagree or a plugin note names a later version.
   `electron/package.json` stays at `0.0.0`.
2. **Write what it did**, in three places:
   - `RELEASES.md`: what changed and, honestly, what wasn't tried in the running app.
   - `src/tour/releases.ts`: the entry the "What's new" card shows after an update
     (headline, features, enhancements, fixes). The newest entry the user's version has
     reached is the one offered, so a patch with nothing worth announcing isn't listed.
     Add a `tour` only for a release with something to show; its pictures go in
     `src/assets/whats-new/` and ship in the app, so keep them few and small. Older tours
     stay, to be taken again from Settings > About, so a step has to still make sense later.
   - `src/app/help.ts`: the article for any interface that changed, in the same pull request.
3. **Check it**: `bun run typecheck` and `bun test` (the full suite is for this step, not
   every edit). Cards, layout and anything that needs a real window have e2e scripts (see
   `CLAUDE.md`); they drive the window and some cost money, so run them one at a time and
   only when the author agrees.
4. **Merge** through a GitHub pull request with a merge commit. A pull request builds
   installers only if it touches the Rust side, dependencies or the build configuration
   (`scripts/ci/needsInstallers.ts`); run the Build workflow on the branch by hand when
   packaging is in doubt.

## Publishing

Release notes go in a Markdown file (it becomes the GitHub release's body; the existing ones
are a `## <version>` heading and one short paragraph per change, **Fix:** or **New:**).

```
gh workflow run release.yml --ref main -F notes=@notes.md -f dry_run=true   # builds everything, publishes nothing
gh workflow run release.yml --ref main -F notes=@notes.md                   # the real one
gh run watch                                                                # about 8 minutes
```

`release.yml` only runs on `main`. It reads the version from `package.json`, refuses to
continue if `v<version>` is already tagged, runs the checks (`build.yml`; its Tauri
installers are a check only), builds the Electron installers (`electron.yml`: Windows `.exe`
and `.msi`, Linux `.AppImage`, `.deb` and `.rpm`, macOS `.dmg`), insists on exactly one of each,
then tags `v<version>` and publishes a full release, not a draft or pre-release (the update
check ignores those).

Afterwards, check the release page lists the six installers and that "Latest" is the new one.
Tinkr checks for updates at startup and every hour; it only says a newer one exists and
installs nothing.

## Publishing a version again (overwriting a release)

Normally a fix gets the next patch number. If you decide to republish the same version
(for example 3.1.1, because it was out for only a day), know what that means:

- Anyone who already installed it has the same version number, so Tinkr never offers them the
  new build. They keep the old one until a later version comes out.
- The old installers are deleted, and the tag moves to a new commit.
- Between deleting and the new publish (about 8 minutes) the latest release is the previous
  one.

Steps:

1. Merge the fix to `main` first, with the version unchanged.
2. Run the workflow with `-f dry_run=true` and wait for it to pass. A dry run skips the "tag
   already exists" check, so it doesn't prove the real run will pass; it proves the builds do.
3. Delete the old release and its tag:
   ```
   gh release delete v3.1.1 --cleanup-tag --yes
   ```
4. Run the workflow for real, with new notes. It tags `main`'s current commit.

If the real run fails after step 3, there is no release for that version until a run
succeeds. Fix the cause and run it again; don't leave it deleted.

## Things that have gone wrong

- **Plugins not loading on Windows (3.0.0)**: plugin files were requested from the old
  Tauri address. Windows is not covered by CI's checks of the running app; try an installer
  on Windows before telling people it is fixed.
- **A click that threw and showed nothing (3.1.0)**: Vue catches errors in event handlers
  and only calls `console.error`, so the Console panel stayed empty. Turn on Settings >
  Console > Dev mode to see Tinkr's own errors there.
