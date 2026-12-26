# Feishu CLI

Violet Desk bundles the unmodified native executable of
[larksuite/cli v1.0.102](https://github.com/larksuite/cli/releases/tag/v1.0.102).
The [MIT license](LICENSE) comes from the upstream release archive. The executable and
a copy of its license are placed in the application resources directory under
“bin” at build time. Authorization and profile data remain on the user's machine.

Use the official release archive for the target operating system and CPU.
Verify the archive against the published checksums, extract it, and point
LARK_CLI_PATH to the native executable, or put the native executable on PATH.
An npm launcher script alone will not work inside a portable application.
Run “npm run build” on the target OS with a native Node installation to produce
the application folder for that architecture. Keep the entire folder together.
The packaged app has no developer signing or notarization configuration.
