# Aegis releases

Use **Actions → Release → Run workflow** on `master`. A tag push no longer starts a build. Do not push or move a release tag by hand. Prepare a version bump through the normal PR process, including both lockfile versions. Choose the exact 40-character master SHA and the package version without a leading v. A dispatch races safely with a new push because a different SHA fails selection.

For a rehearsal with the existing version, run in a clean checkout.

```sh
git fetch origin master
sha=$(git rev-parse origin/master)
version=$(git show "$sha:package.json" | jq -r .version)
gh workflow run release.yml --ref master -f intent=rehearse -f sha="$sha" -f version="$version" -f compression=hybrid
```

For a real release, select **publish** and an unused stable version higher than Latest. This starts the candidate before approval. Keep the default hybrid setting for level 5 ZIP compression and UDBZ disk images. The first upgrade from the previous compression setting can require almost a full ZIP download. Use **maximum** to rebuild a fresh candidate with the previous compression settings.

## Review and delivery

Full tests and four packaging jobs start after selection. Mac jobs use separate ARM hosts to build ARM64 and x64. Both check Developer ID signatures, notarization, helpers, the unpacked update ZIP and the disk image. Windows and Linux retain the existing unsigned distribution policy. The seal job binds successful job IDs, run ID, source, version, compression, intent, four archive IDs and digests and the 15 final file hashes. The Mac feed combines both architectures.

Open the seal job summary. Compare the version, SHA, intent, receipt ID and digest with the intended build. Inspect test results, signing logs and the update file set before approving that run in **Review deployments**. Approve only the expected environment. The two environments restrict deployment to the master branch, require the owner and disable admin bypass. A sole owner can approve a dispatch they started. Environment and owner IDs in `.github/distribution/candidate.py` must match the protection settings. A recreated environment cannot silently replace the original.

- **aegis-release-rehearsal** has read-only delivery. It fetches the same archives, verifies every file, then exercises the Linux updater on loopback. A rehearsal cannot become a production run.
- **aegis-release** grants contents write only to the approved production job. It verifies the approval and receipt again, resumes only its own draft, checks the server digests, creates an annotated tag at the selected SHA and makes the draft public. Inspect the resulting Latest release and all assets. Review generated notes for user-facing English.

Archives expire after five days and are downloadable by signed-in users of this public repository. Use trusted source only. Do not use this workflow for confidential previews.

## Recovery

Use **Re-run failed jobs** in the same run for runner allocation, signing or network errors. The build matrix keeps successful siblings. If a build is repeated, seal and approve the new receipt. A changed, incomplete or expired candidate requires a fresh run. A failed upload can resume against the same receipt when all existing files match. Inspect unexpected assets, conflicting tags or drafts manually. Never force a tag or replace a published file.

To stop a pending release, reject the deployment or cancel the run. To revert the workflow itself, first stop outstanding candidates, then revert the introducing PR via a reviewed PR, keeping tag pushes paused. The pre-change release workflow builds and publishes on v-prefixed tags. Do not enable two publishers at once. A version already distributed needs a new higher version for a corrective update.
