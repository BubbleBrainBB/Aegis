# Aegis releases

A single owner dispatch authorizes **one exact release**. A successful `publish` goes live automatically. There is no pause for reviewing built files. Review the source, release intent, version and commit before dispatch. A PR, push or tag cannot start this workflow. Never push or move a release tag manually.

## Prepare and confirm once

Prepare the version through a normal PR, including both root versions in the lockfile. A production version must be a new stable version higher than Latest. Fetch master and display the exact proposed request. Start with the read-only rehearsal shown here. For a real release set `intent=publish` **before** showing the request to the owner.

```sh
git fetch origin master
sha=$(git rev-parse origin/master)
version=$(git show "$sha:package.json" | jq -er .version)
intent=rehearse
compression=hybrid
confirmation="$intent v$version $sha"
printf 'BubbleBrainBB/Aegis master · %s · %s\n' "$confirmation" "$compression"
```

After the owner confirms that request, submit it unchanged from their authenticated GitHub account. Do not refresh or silently substitute the SHA. A changed request needs its own confirmation.

```sh
gh workflow run release.yml --repo BubbleBrainBB/Aegis --ref master \
  -f intent="$intent" -f sha="$sha" -f version="$version" \
  -f compression="$compression" -f confirmation="$confirmation"
```

Alternatively use **Actions → Release → Run workflow** on `master`. Enter the matching fields and the exact confirmation text `<intent> v<version> <40-character SHA>`. Submitting this form is the authorization. The default `rehearse` cannot be promoted. Hybrid uses level 5 ZIP and UDBZ DMG. A compression change can make the first update nearly a full download. Choose `maximum` for the previous setting.

## What the run proves

Only BubbleBrainBB (GitHub ID 108770159) can initiate or retry. GitHub's dispatch record identifies the account. It cannot distinguish a human from an agent using that account. Keep account credentials private and obtain the owner's confirmation before acting on their behalf. The workflow checks the event sender, original actor, retry actor, repository, workflow, branch, checkout, version and inputs against the GitHub run. The selected SHA must be the tip of master at selection. Later pushes never replace it.

The select summary records the run ID, timestamp, scope and SHA-256 of the authorization. Seal and delivery independently reconstruct it. A different run, version, intent, compression or SHA cannot reuse this receipt. Full tests and four packages run together. Mac ARM64 and Intel run on separate hosts with Developer ID signing, notarization and ZIP, DMG and helper checks. Windows and Linux retain their existing unsigned distribution policy. The seal receipt binds eight successful jobs, four archive IDs and digests, the merged Mac manifest and all 15 final SHA-256 values. Inspect the job summaries and receipt for the audit record.

- **aegis-release-check** is the isolated, read-only environment. Delivery restores the same sealed files and runs the Linux updater on loopback. It has no production write token. The legacy environment `aegis-release-rehearsal` is unused by new runs.
- **aegis-release** is reserved for production. Only its delivery job has contents write permission. It serializes deliveries, verifies the authorization and original files again, checks version ordering and server digests, creates the annotated tag and publishes the verified draft. Check the tag, Latest, release notes, 15 assets and three online updater manifests after publication. Preserve the hidden receipt marker when editing release notes.

Both active environments are pinned by ID and allow only the branch `master`, with admin bypass disabled. Keep repository write access restricted to trusted maintainers. Protect the release workflow and scripts when granting access. No production access token belongs in build jobs. Archives are downloadable by signed-in users of this public repository. Do not use them for confidential previews.

## Recovery and rollback

Cancel an unwanted run immediately, before publication. An existing dispatch expires after five days even across retries. For transient failures the owner can use **Re-run failed jobs** in the same run. Successful build siblings stay intact. Rebuilt files must pass sealing again. A delivery retry can resume only its own draft with matching files and receipt. Inspect conflicting tags, drafts or assets manually. Never replace a published file. Correct a distributed release with a higher version.

To restore manual approval, first suspend dispatch and stop in-flight production runs. In **Settings → Environments → aegis-release** restore BubbleBrainBB as the required reviewer, allow self-review for the sole owner, keep administrator bypass disabled and retain only the `master` branch policy. Verify settings before resuming. GitHub will again wait before starting the write job. To restore the previous script-level review check as well, restore the reviewer **first**, then revert the single-confirmation PR via the normal PR process. Keep the previous protected rehearsal environment intact. Do not enable any tag publisher.
