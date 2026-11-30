// @talqava/app-sdk: build apps for Talqava Office. See README.md for the app contract.
export { PERMISSIONS, checkManifest, compareVersions, fileNameOk, manifestProblems, type Manifest, type Permission } from "./manifest.ts";
export { PACKAGE_LIMIT, catalogEntry, newSigningKey, openCatalog, openPackage, openSigned, packApp, sha256, sign, type AppPackage, type Catalog, type CatalogEntry, type Signed, type SigningKey, type TrustedKeys } from "./signing.ts";
export { catalogOf, packFolder, readKey } from "./cli.ts";
