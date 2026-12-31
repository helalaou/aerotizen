using System;
using System.IO;
using System.Runtime.InteropServices;

// Fixed local SELECTs only. No row contents, database paths or SQL errors cross the wire.
internal static class HomeEvidence
{
    internal const uint SdkUid = 901;
    internal const string Launcher = "DclHome001.Home";
    internal const string MainOperation = "http://tizen.org/appcontrol/operation/main";
    private const string Sqlite = "libsqlite3.so.0";
    private const int OpenReadOnly = 1;
    private const int NullTerminated = -1;
    private const int Row = 100;
    private const int Done = 101;
    private const int SqlError = 1;
    private const string MainOnly = "SELECT count(*) FROM main.appsvc WHERE operation='" + MainOperation + "'";
    private const string Defaults =
        "SELECT count(CASE WHEN operation='" + MainOperation + "' THEN 1 END)," +
        " count(CASE WHEN pkg_name='" + Launcher + "' THEN 1 END)," +
        " count(CASE WHEN operation='" + MainOperation + "' AND pkg_name='" + Launcher +
        "' AND mime_type='NULL' AND uri='NULL' THEN 1 END) FROM main.appsvc";
    private const string RegistrationTables =
        "SELECT count(CASE WHEN name='managed_app' THEN 1 END)," +
        " count(CASE WHEN name='key_filter' THEN 1 END) FROM main.sqlite_master WHERE type='table'";

    [DllImport(Sqlite)] private static extern int sqlite3_open_v2(string path, out IntPtr db, int flags, IntPtr vfs);
    [DllImport(Sqlite)] private static extern int sqlite3_prepare_v2(IntPtr db, string sql, int size, out IntPtr stmt, IntPtr tail);
    [DllImport(Sqlite)] private static extern int sqlite3_step(IntPtr stmt);
    [DllImport(Sqlite)] private static extern long sqlite3_column_int64(IntPtr stmt, int column);
    [DllImport(Sqlite)] private static extern int sqlite3_finalize(IntPtr stmt);
    [DllImport(Sqlite)] private static extern int sqlite3_close(IntPtr db);
    [DllImport("libapp-context-manager-common.so")]
    private static extern int util_get_appbooting_supported_webapp_byappid(string app, out int supported);

    internal static string StartupEligibility()
    {
        int supported;
        int code = util_get_appbooting_supported_webapp_byappid(Launcher, out supported);
        if (code != 0) return "unavailable," + code;
        return "ok,0," + (supported == 1 ? "1" : supported == 0 ? "0" : "other");
    }

    internal static string Owner() => Read("/opt/dbspace/user/5001/.appsvc.db", Defaults, 3);
    internal static string Global() => Read("/opt/dbspace/.appsvc.db", Defaults, 3);
    internal static string Sdk() => Read("/opt/dbspace/user/901/.appsvc.db", Defaults, 3);
    internal static string Routing() => Read("/opt/dbspace/.app-context.db", RegistrationTables, 2);

    private static string Read(string path, string query, int columns)
    {
        // File.Exists also returns false on access errors. Preserve that distinction.
        try { File.GetAttributes(path); }
        catch (FileNotFoundException) { return "not_found,-"; }
        catch (DirectoryNotFoundException) { return "not_found,-"; }
        catch (UnauthorizedAccessException) { return "denied,-"; }
        catch (IOException) { return "error,-"; }

        IntPtr db = IntPtr.Zero, statement = IntPtr.Zero;
        try
        {
            int code = sqlite3_open_v2(path, out db, OpenReadOnly, IntPtr.Zero);
            if (code != 0) return "open_failed," + code;
            code = sqlite3_prepare_v2(db, query, NullTerminated, out statement, IntPtr.Zero);
            // A different firmware may have the operation column without the other fields.
            bool partial = code == SqlError && query == Defaults;
            if (partial)
            {
                code = sqlite3_prepare_v2(db, MainOnly, NullTerminated, out statement, IntPtr.Zero);
                columns = 1;
            }
            if (code != 0) return "prepare_failed," + code;
            code = sqlite3_step(statement);
            if (code != Row) return "read_failed," + code;
            var counts = new long[columns];
            for (int i = 0; i < columns; i++) counts[i] = sqlite3_column_int64(statement, i);
            code = sqlite3_step(statement);
            if (code != Done) return "read_failed," + code;
            return (partial ? "main_only,0," : "ok,0,") + string.Join(",", counts);
        }
        finally
        {
            try { if (statement != IntPtr.Zero) sqlite3_finalize(statement); }
            finally { if (db != IntPtr.Zero) sqlite3_close(db); }
        }
    }
}
