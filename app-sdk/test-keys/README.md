# The test signing key: for building and testing only

`talqava-test-key.json` signs the apps in `apps/` while Talqava's real app-signing key does not exist yet. **Its secret half is public, here, so anything it signs can be faked by anyone.** It is never copied into a build of Office (see `desktop/prepare-server.mjs` and the `Dockerfile`).

Before release, Talqava's real key is made on a computer that is not online, its public half replaces `talqava-test` in `src/local/app-keys.ts`, and the catalog is signed again with it. The steps are in `docs/app-catalog.md`.
