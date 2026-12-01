// The keys Office trusts to sign apps and the app catalog, by name: the raw Ed25519 public key, in base64.
//
// Office adds an app only when its package, and the catalog that lists it, carry a signature from one of these keys.
//
// BEFORE RELEASE: "talqava-test" is a key for building and testing, and its secret half is in the repository
// (app-sdk/test-keys/), so anyone can sign with it. Ricky makes the real key on a computer that is not online
// (`talqava-app keygen talqava-2026 key.json`, see docs/app-catalog.md), its public half replaces the test key
// here, and the catalog is signed again with it. test/local/app-catalog.test.ts says which keys are listed.
export const TRUSTED_APP_KEYS: Record<string, string> = {
  "talqava-test": "Ymp+67BgR06u3/wYPGSp/yv2IDfX7eFpKuOgRb7bBZk=",
};
