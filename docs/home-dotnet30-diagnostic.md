# Read-only .NET 3.0 runtime diagnostic

Issue [#84](https://github.com/helalaou/AeroTizen/issues/84) reports a Tizen 5.5 TV
with no `/usr/bin/dotnet`, executable `dotnet-launcher` binaries, and runtime
directories up to `3.0.0`. `home probe` only inventories files. This separate
command tests managed startup and native getter access:

```sh
aerotizen --tv TV_IP home diagnose-runtime --output home-runtime-diagnostic.json
```

This command runs only `/usr/bin/dotnet-launcher --standalone` with the bundled
`netcoreapp3.0` diagnostic. It does not fall back to another launcher, acquire
root, install a package, launch an app, or use the Home query/writer helpers.
The existing `home probe`, `status`, `backup`, `apply` and `restore` routes are
unchanged. On the reported TU8079 / Tizen 5.5, both standalone launchers exited 0
without console startup evidence. The file-marker version also observed no
startup marker with `dotnet-launcher-inhouse`. The app-context mode below has not
yet been tested on that TV. On dosolly's GU65TU7179UXZG, the
[file report](https://github.com/helalaou/aerotizen/pull/320#issuecomment-7392911907)
confirmed completion with the standard launcher and `--app-context` on firmware
T-KTSU2DEUC-2743.0. All four libraries loaded. The Home and startup strings
returned code 2 and the main operation returned -2. Home from YouTube opened
Samsung Home. HDMI was unavailable.

For this TU7179 follow-up, use only the [app-context command](#test-the-installed-aerotizen-app-context)
below. Leave the TV settings unchanged. One run collects all comparisons.

The SDK transport starts as UID 901. The diagnostic reports its actual UID/GID,
runtime description, process bitness, Linux capability masks, `NoNewPrivs`, and
a limited security-label category. Missing metadata is `null`. The `User` category
does not include any package-specific label suffix. It checks four Home-related libraries,
reads fixed settings and registration details, and requests aggregate evidence
through read-only SQLite connections. It releases
returned native memory. Native checks are skipped outside a 32-bit Tizen process
or if the managed UID differs from SDK UID 901.

Schema 4 retains these schema 3 checks in `getters`.

- String reads report only `DclHome001.Home`, `com.samsung.tv.csfs`,
  `com.samsung.tv.coba.home`, `org.tizen.tv-viewer`, `empty` or `other`.
  The helper filters values before writing to either output. The CLI validates
  them again. `auto_start` reports 0, 1 or `other`.
- `db/appfw/booting_appid` is a candidate based on the readable backup key.
  Its presence and purpose on this firmware are unknown.
- `integer.*` tests the same keys with the integer getter. Only the return
  code is recorded. Success can indicate a different representation.
- `control_string` and `control_integer` use the same synthetic key under
  `db/appfw`. `control_operation` uses a synthetic operation. These names
  should be unassigned. Compare like calls only. String failures report
  errno, while integer and operation failures report API return codes.
  Matching errors cannot prove absence or rule out access restrictions.
- Registration checks cover AeroTizen, Samsung Home, Coba Home and TV Viewer.
  The [TU7103 report](https://github.com/oghuzrustamli/samsung-tizen-home-launcher/blob/main/docs/FINDINGS.md)
  identifies two Samsung components. Registration alone does not show which
  one handles Home.

## Schema 4 evidence and limits

The [CleanFrame LS03T report](https://github.com/nthnclrk/CleanFrame/blob/8ebf35680027446aa69bbe2e4e19098b8f157105/docs/frame-2020.md)
describes a different model and firmware. The following checks test whether
the TU7179 has similar initial conditions. They cannot authorise a write.

### Native Home

Compare the return code in `getters.main_operation` with
`home_operation.app_pointer_null` from the same call. Only `true` means the
native pointer was null. A JSON null means the observation was unavailable.

The probe opens the owner (5001), global and SDK (901) `.appsvc.db` stores
with SQLite read-only access. Each `home_operation.defaults` entry counts
main-operation rows, all rows for `DclHome001.Home`, and rows for that launcher
with the main operation and literal `NULL` MIME and URI markers. Only counts
and fixed statuses leave the TV. A different schema may give `main_only`
with just the main count. Missing, denied, failed and skipped reads have no
count. Never substitute zero for an unknown count.

A return of -2, a null pointer and zero main rows across readable stores
are consistent with an unassigned operation. Check every scope. Missing or
partial evidence, existing launcher defaults or a conflicting assignment
require review. The reads are sequential and do not form a backup.

The [reference recovery policy](https://github.com/nthnclrk/CleanFrame/blob/8ebf35680027446aa69bbe2e4e19098b8f157105/scripts/native-home/frame-2020/Home.cs.in)
checks firmware and library identity, preserves the original state privately
and confines removal to a single trial default. Removing an app's defaults
can affect unrelated operations. A future implementation needs a verified
baseline, no conflicting defaults, and readback of the original absence
after removal. Do not guess a Samsung app ID or create missing vconf keys.

### Physical Home key

`home_key_tables` checks only for the `managed_app` and `key_filter` tables
in `.app-context.db`. It reads no key rules. Table presence cannot confirm a
managed launcher, permission to register a rule or a physical button result.

[CleanFrame's Frame profile](https://github.com/nthnclrk/CleanFrame/blob/8ebf35680027446aa69bbe2e4e19098b8f157105/scripts/native-home/frame-2020/README.md#optional-signed-home-route)
uses one signed router. A [TU6979 owner on T-KTSU2DEUC-2743.0](https://github.com/andrearicci93/vetro/issues/95#issuecomment-7913264549)
reported needing a separate managed-app registration before the signed
`XF86Home` rule worked. Full two-package removal remains unverified.
The rule takes effect at install time. Before a separate trial, verify exact
identities, preserve the original rules privately and plan removal of the
router before the registration package. Compare restored state and test the
physical key from an app and HDMI independently. No package is installed here.

### Startup

`startup_eligibility` records only the result of the web-app boot eligibility
getter for aerotizen. Review it separately from `auto_start` and
`db/first_screen/type`. A positive result cannot establish power-on behaviour.
No startup setting is changed and no reboot is needed.

## Report handling

Reports include fixed launcher error categories for recognised messages, such as
`runtime_load_failed` and `access_denied`. The probe checks console output and,
if readable, the first 8 KiB of a current Samsung error log for the launcher PID.
It leaves the system log in place. Raw messages, device IDs, IP addresses, app
lists, account data and signing material are excluded from the report.

The command uploads one temporary script, a DLL and its runtime configuration to
the standard SDK tools folder. The script prepares a temporary startup marker
that the helper updates as soon as it enters `Main()`. The script reads the
marker separately from the console. It also creates an empty private report
file. The helper flushes each result and a checkpoint before each operation to
that file, and records its own return code. Console errors do not stop the checks.
The script reads at most 16 KiB of this file and removes both files with the
other staged files. Unknown app IDs, argument contents and exception messages
are not recorded. An incomplete final record is discarded after a forced stop.
A TV-side watchdog attempts to terminate the launcher after 12 seconds, then
attempts a forced stop two seconds later. The
report is saved only after the transport confirms staging cleanup. If the launcher
changes identity so it cannot be stopped, or the connection fails, the transport
can time out and cleanup is unconfirmed. Stop and share the short error; do not
run further tests until the failure is understood.

Allow the TV to connect back to the computer through the local firewall. Existing
report files and symlinks are refused, including a file created during the run.
The output's parent folder must already exist. Review the report before sharing.

## Interpret the report

- `execution.state: completed`: the diagnostic reached its final marker and exited
  successfully. Check each library/getter result separately.
- `missing_launcher`: the selected executable is absent or not executable.
- `failed`: the executable failed, or no complete managed report was received.
- `timed_out`: the watchdog reached its time limit.
- `execution.startup_marker: written` confirms that managed code ran even when
  the launcher did not forward console output. `not_observed` means the marker
  stayed unset. `null` means it could not be checked. The marker requires write
  access from the launched process. `managed_started` is true if either the file
  or the console shows startup.
- `launcher.errors` contains recognised error categories. An empty list can also
  mean the launcher emitted no matching message or its log was unavailable.
- `execution.report_source`: `file` uses the flushed file results; `console` uses
  console results when no file results arrived; `null` means neither arrived.
  Partial file results are never combined with console results to claim completion.
- `execution.last_stage` is the last checkpoint before an operation, or `complete`
  after the checks. A missing result for that stage helps locate where progress
  stopped. It does not identify the cause by itself.
- `execution.argument_count` records only the count, never argument contents.
- `execution.managed_exit_code` is the helper's return code, separate from the
  launcher's exit code. `execution.error_category` is a fixed safe category for
  a caught managed failure or unexpected arguments. Native crashes and forced
  termination can leave only the preceding checkpoint.
- `launcher.app_context_requested` records whether `--app-context` was selected.
  It describes the requested environment, not proof that Samsung accepted it or
  that managed code started. Use the startup and getter results for that evidence.
- Getter `ok`: the native getter returned successfully.
- Getter `absent`: the app-manager getter explicitly reported no such app.
- `missing_library`, `missing_symbol`, `unavailable`, `error` or `skipped`: the
  relevant check did not establish readable state. Its code can be `null`.

`native_home_supported` remains `null` in every case. This diagnostic is not a Home
backup. Even all-successful getters do not prove write permissions, physical Home
routing, boot behavior or recovery. Do not run `home apply` based on this report.

The inventory's empty version list for `/usr/share/dotnet.tizen/netcoreapp` means
no version-named subdirectories were retained; that directory can contain DLLs.
This diagnostic tests the runtime actually selected by Samsung's launcher. The
target framework does not guarantee that the selected runtime is exactly 3.0.0.

## Test another launcher separately

Only if requested after reviewing the first result, select the other binary and
use a different report path:

```sh
aerotizen --tv TV_IP home diagnose-runtime --launcher dotnet-launcher-inhouse --output home-runtime-inhouse.json
```

Flutter Tizen documents the
[`--standalone` launch form](https://github.com/flutter-tizen/flutter-tizen/wiki/Profiling-the-engine).
A [different TV report](https://github.com/chris-ritsen/samsung-tv-root/issues/1#issuecomment-6388715821)
describes managed startup with cleared effective capabilities. Neither reference
establishes compatibility or getter access on the issue #84 device.

## Test the installed AeroTizen app context

CleanFrame's separate [2020 Frame helper instructions](https://github.com/nthnclrk/CleanFrame/blob/main/scripts/native-home/frame-2020/README.md)
set `APP_ID` to the installed launcher when invoking `dotnet-launcher --standalone`.
CleanFrame's firmware and owner-supplied transport differ
from the issue #84 TVs.

After reviewing the previous report, run the same selected launcher with an
explicit AeroTizen context and a new output path:

```sh
aerotizen --tv TV_IP home diagnose-runtime \
  --launcher dotnet-launcher --app-context \
  --output home-runtime-tu7179-settings-v4.json
```

This mode first checks the installed-app list for `DclHome001.Home`. If it cannot
confirm that app, it stops before staging the runtime probe. It sets `APP_ID` only
for the selected diagnostic process. It does not install or launch another app,
change the installed launcher, or change Home/startup/watcher settings. The
managed payload, getters, time limit, and cleanup are the same in both modes.

Without `--app-context`, the probe explicitly clears `APP_ID` so an inherited SDK
shell value cannot affect the comparison. Do not run both launchers or modes as
an automatic fallback. Review each result before requesting another run. A
successful runtime probe still does not establish Home writes or recovery;
keep `home apply` on hold.

## Payload and local validation

The small diagnostic manifest is committed so a source install includes it without
a host .NET SDK. It contains checksum-verified managed IL and runtime configuration,
with a hash of the source, project and SDK pin. It contains no Samsung binaries. Rebuild it
with .NET SDK 6.0.428:

```sh
python tools/build_home_runtime_probe.py
python tools/build_home_runtime_probe.py --check
```

The existing Python test suite rebuilds and compares the committed payload when
SDK 6.0.428 is available (as configured in CI). Local fake-TV tests cover success,
startup failure, missing executables, timeout, altered payloads, hidden console
output, partial file results, report symlinks, output redaction, file publication
and confirmed staging cleanup. Compiled host checks also cover a hidden or closed
console and unexpected arguments. They do not replace a physical TV
test. Full older-TV Home support remains separate work.
