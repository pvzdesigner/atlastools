const os = require("node:os");

try {
  os.userInfo();
} catch {
  // Some Windows/Node 24 hosts can return UV_ENOMEM from GetUserProfileDirectory
  // even though the process has a valid environment. tsx only needs a stable
  // username to choose its temporary directory, so provide that narrow fallback.
  os.userInfo = () => ({
    username: process.env.USERNAME || "atlas",
    uid: -1,
    gid: -1,
    shell: null,
    homedir: process.env.USERPROFILE || os.homedir(),
  });
}
