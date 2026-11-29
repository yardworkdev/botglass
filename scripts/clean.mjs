/**
 * Remove dist/ before a build.
 *
 * tsc only writes the files it is asked for; it never deletes. Without this,
 * switching branches leaves the previous branch's compiled tests in dist/, and
 * `npm test` runs them — a test file from a branch you are no longer on can fail
 * the suite you are on, which is exactly what happened after the share-card
 * branch was created from a checkout that had run other tests.
 */

import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist", import.meta.url));
rmSync(dist, { recursive: true, force: true });
