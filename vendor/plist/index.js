// Compatibility shim: @electron/packager and @electron/osx-sign expect a default
// export from plist, while the patched plist 5.x releases expose named exports only.
// The patched implementation stays under the original package name (plist-core alias).
import * as plist from "plist-core";

export default plist;
export const { parse, parseOpenStep, parseBinary, build, buildBinary } = plist;
