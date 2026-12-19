# Patches

`0001-gecko-integration.patch` changes a few Gecko build files so the `coldfox` application
can be built (`--enable-application=coldfox`). Everything else lives in `../coldfox/`, which
`scripts/apply-patches.ps1` copies into the Gecko tree.
