// Exercise the shipped DLL against local fixtures without changing its TV-only entry point.
using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

var assembly = Assembly.LoadFile(Path.GetFullPath("AeroTizenRuntimeProbe.dll"));
NativeLibrary.SetDllImportResolver(assembly, (name, _, _) =>
    name == "libsqlite3.so.0" && OperatingSystem.IsMacOS()
        ? NativeLibrary.Load("/usr/lib/libsqlite3.dylib") : IntPtr.Zero);
var type = assembly.GetType("HomeEvidence", throwOnError: true);
const BindingFlags Flags = BindingFlags.Static | BindingFlags.NonPublic;
var read = type.GetMethod("Read", Flags);
void Check(string fixture, string query, int columns)
{
    var sql = type.GetField(query, Flags).GetRawConstantValue();
    Console.WriteLine(read.Invoke(null, new object[] { Path.Combine("fixtures", fixture), sql, columns }));
}
foreach (var fixture in new[] { "empty", "assigned", "minimal", "unexpected", "missing" })
    Check(fixture, "Defaults", 3);
Check("empty", "RegistrationTables", 2);
