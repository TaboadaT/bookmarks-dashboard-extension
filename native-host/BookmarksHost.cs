/*
 * Ayudante nativo de "Bookmarks Dashboard".
 *
 * Una extensión de Chrome NO puede leer el disco por su cuenta: no hay fs, ni
 * chrome.fileSystem, ni ninguna API que devuelva los marcadores de otro
 * navegador. Chrome además bloquea AppData y la carpeta del usuario en su
 * selector de carpetas, así que la única forma de que la detección sea de UN
 * clic es un pequeño programa nativo que hable con la extensión por
 * "native messaging".
 *
 * Este programa:
 *   - escucha por stdin mensajes con el protocolo de native messaging
 *     (4 bytes little-endian con el tamaño + JSON UTF-8),
 *   - busca los perfiles de los navegadores instalados en las rutas
 *     habituales del usuario actual,
 *   - devuelve los ficheros de marcadores EN TROZOS (Chrome limita a 1 MB
 *     cada mensaje del host), y
 *   - termina.
 *
 * Es de SÓLO LECTURA:
 *   - no acepta rutas del exterior (sólo el comando "detect" y "ping"),
 *   - no escribe nada en disco,
 *   - no lanza procesos,
 *   - sólo mira las carpetas conocidas de navegadores del usuario actual.
 *
 * Compilado con el csc.exe de .NET Framework 4 (C# 5: sin interpolación ni
 * expresiones modernas, para que compile en cualquier Windows 10/11).
 */

using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

internal static class BookmarksHost
{
    // Versión del protocolo. La extensión la muestra en el panel.
    private const string Version = "1.1.0";

    // Tamaño de cada trozo de base64. Chrome corta los mensajes del host a
    // 1 MB, así que 384 KB de base64 por mensaje deja margen de sobra.
    private const int TamanoTrozo = 384 * 1024;

    // Un Bookmarks enorme no debe tumbar el host en memoria.
    private const long TamanoMaximoFichero = 48L * 1024 * 1024;

    // Tope de perfiles por navegador (una instalación real tiene pocos).
    private const int PerfilesMaximos = 80;

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static Stream _entrada;
    private static Stream _salida;

    private static int Main(string[] args)
    {
        Json.MaxJsonLength = int.MaxValue;
        _entrada = Console.OpenStandardInput();
        _salida = Console.OpenStandardOutput();

        try
        {
            while (true)
            {
                string texto = LeerMensaje();
                if (texto == null) break;
                Procesar(texto);
            }
        }
        catch (Exception e)
        {
            // Nunca se escribe texto suelto por stdout: corrompería el
            // protocolo. Los errores van como mensaje JSON.
            try { Enviar(Error("host-error", e.Message)); }
            catch (Exception) { }
            return 1;
        }

        return 0;
    }

    /* ------------------------------------------------------------ Protocolo */

    private static void Procesar(string texto)
    {
        Dictionary<string, object> peticion;
        try
        {
            peticion = Json.Deserialize<Dictionary<string, object>>(texto);
        }
        catch (Exception)
        {
            Enviar(Error("bad-json", "The request was not valid JSON."));
            return;
        }

        string comando = peticion != null && peticion.ContainsKey("cmd")
            ? Convert.ToString(peticion["cmd"])
            : "";

        if (comando == "detect")
        {
            Detectar();
            return;
        }

        if (comando == "ping")
        {
            Dictionary<string, object> info = new Dictionary<string, object>();
            info["evento"] = "pong";
            info["version"] = Version;
            info["plataforma"] = Plataforma();
            Enviar(info);
            return;
        }

        Enviar(Error("unknown-command", "Unknown command: " + comando));
    }

    private static string LeerMensaje()
    {
        byte[] cabecera = new byte[4];
        if (LeerExacto(cabecera, 4) < 4) return null;

        int largo = cabecera[0]
            | (cabecera[1] << 8)
            | (cabecera[2] << 16)
            | (cabecera[3] << 24);

        // Una petición nuestra son dos campos: 1 MB es un techo de sobra.
        if (largo <= 0 || largo > 1024 * 1024) return null;

        byte[] cuerpo = new byte[largo];
        if (LeerExacto(cuerpo, largo) < largo) return null;
        return Encoding.UTF8.GetString(cuerpo);
    }

    private static int LeerExacto(byte[] destino, int cantidad)
    {
        int total = 0;
        while (total < cantidad)
        {
            int leidos = _entrada.Read(destino, total, cantidad - total);
            if (leidos <= 0) break;
            total += leidos;
        }
        return total;
    }

    private static void Enviar(Dictionary<string, object> mensaje)
    {
        byte[] cuerpo = Encoding.UTF8.GetBytes(Json.Serialize(mensaje));
        byte[] cabecera = new byte[4];
        cabecera[0] = (byte)(cuerpo.Length & 0xff);
        cabecera[1] = (byte)((cuerpo.Length >> 8) & 0xff);
        cabecera[2] = (byte)((cuerpo.Length >> 16) & 0xff);
        cabecera[3] = (byte)((cuerpo.Length >> 24) & 0xff);

        _salida.Write(cabecera, 0, 4);
        _salida.Write(cuerpo, 0, cuerpo.Length);
        _salida.Flush();
    }

    private static Dictionary<string, object> Error(string codigo, string mensaje)
    {
        Dictionary<string, object> m = new Dictionary<string, object>();
        m["evento"] = "error";
        m["codigo"] = codigo;
        m["mensaje"] = mensaje;
        return m;
    }

    /* ------------------------------------------------------------ Detección */

    private sealed class Ubicacion
    {
        public string Nombre;
        public string Clave;
        public string Familia; // "chromium" | "firefox"
        public string Ruta;

        public Ubicacion(string nombre, string clave, string familia, string ruta)
        {
            Nombre = nombre;
            Clave = clave;
            Familia = familia;
            Ruta = ruta;
        }
    }

    private sealed class Fuente
    {
        public string Navegador;
        public string Clave;
        public string Perfil;
        public string Ruta;
        public string Archivo;
        public string Formato;
        public byte[] Datos;
    }

    private static void Detectar()
    {
        List<Fuente> fuentes = new List<Fuente>();
        List<object> avisos = new List<object>();
        List<object> buscados = new List<object>();

        foreach (Ubicacion u in Ubicaciones())
        {
            if (!Directory.Exists(u.Ruta)) continue;

            Dictionary<string, object> visto = new Dictionary<string, object>();
            visto["navegador"] = u.Nombre;
            visto["ruta"] = u.Ruta;
            buscados.Add(visto);

            try
            {
                if (u.Familia == "firefox")
                {
                    BuscarFirefox(u, fuentes, avisos);
                }
                else
                {
                    BuscarChromium(u, fuentes, avisos);
                }
            }
            catch (UnauthorizedAccessException)
            {
                AnadirAviso(avisos, u.Nombre, "",
                    "Windows did not allow reading this folder. The extension can " +
                    "still read the file with “Import a file…”.");
            }
            catch (IOException)
            {
                AnadirAviso(avisos, u.Nombre, "",
                    "The folder could not be read (it may be in use).");
            }
        }

        Dictionary<string, object> inicio = new Dictionary<string, object>();
        inicio["evento"] = "inicio";
        inicio["version"] = Version;
        inicio["plataforma"] = Plataforma();
        Enviar(inicio);

        foreach (Fuente f in fuentes) EnviarFuente(f);

        foreach (object a in avisos) Enviar((Dictionary<string, object>)a);

        Dictionary<string, object> fin = new Dictionary<string, object>();
        fin["evento"] = "fin";
        fin["fuentes"] = fuentes.Count;
        fin["avisos"] = avisos.Count;
        fin["buscados"] = buscados;
        Enviar(fin);
    }

    /** Un navegador Chromium: cada subcarpeta con "Bookmarks" es un perfil. */
    private static void BuscarChromium(Ubicacion u, List<Fuente> fuentes, List<object> avisos)
    {
        // Opera (y algunas variantes) guarda "Bookmarks" en la raíz.
        string raiz = Path.Combine(u.Ruta, "Bookmarks");
        if (File.Exists(raiz))
        {
            AnadirFuente(fuentes, avisos, u, "", raiz, "chromium");
        }

        string[] carpetas;
        try
        {
            carpetas = Directory.GetDirectories(u.Ruta);
        }
        catch (Exception)
        {
            return;
        }

        Array.Sort(carpetas, StringComparer.OrdinalIgnoreCase);

        int perfiles = 0;
        foreach (string carpeta in carpetas)
        {
            if (perfiles >= PerfilesMaximos) break;

            string nombre = Path.GetFileName(carpeta);
            if (EsCarpetaIgnorada(nombre)) continue;

            string fichero = Path.Combine(carpeta, "Bookmarks");
            if (!File.Exists(fichero)) continue;

            perfiles++;
            AnadirFuente(fuentes, avisos, u, nombre, fichero, "chromium");
        }
    }

    /** Un contenedor de perfiles de Firefox: se usa la copia más reciente. */
    private static void BuscarFirefox(Ubicacion u, List<Fuente> fuentes, List<object> avisos)
    {
        string[] perfiles;
        try
        {
            perfiles = Directory.GetDirectories(u.Ruta);
        }
        catch (Exception)
        {
            return;
        }

        Array.Sort(perfiles, StringComparer.OrdinalIgnoreCase);

        int vistos = 0;
        foreach (string perfil in perfiles)
        {
            if (vistos >= PerfilesMaximos) break;
            vistos++;

            string nombrePerfil = Path.GetFileName(perfil);
            string backups = Path.Combine(perfil, "bookmarkbackups");
            string sqlite = Path.Combine(perfil, "places.sqlite");

            string copia = CopiaFirefoxMasReciente(backups);
            if (copia != null)
            {
                AnadirFuente(fuentes, avisos, u, nombrePerfil, copia, "firefox");
                continue;
            }

            if (File.Exists(sqlite))
            {
                AnadirAviso(avisos, u.Nombre, nombrePerfil,
                    "Firefox keeps its bookmarks in places.sqlite, which a helper " +
                    "cannot read safely. Export them to HTML or open Firefox once so " +
                    "it creates a bookmarkbackups copy.");
            }
        }
    }

    private static string CopiaFirefoxMasReciente(string carpeta)
    {
        if (!Directory.Exists(carpeta)) return null;

        string[] ficheros;
        try
        {
            ficheros = Directory.GetFiles(carpeta);
        }
        catch (Exception)
        {
            return null;
        }

        // El nombre empieza por la fecha ("bookmarks-2026-04-10_..."), así que
        // el orden alfabético descendente deja la copia más nueva primero.
        List<string> copias = new List<string>();
        foreach (string f in ficheros)
        {
            if (EsCopiaFirefox(Path.GetFileName(f))) copias.Add(f);
        }

        if (copias.Count == 0) return null;

        copias.Sort(StringComparer.OrdinalIgnoreCase);
        copias.Reverse();
        return copias[0];
    }

    private static void AnadirFuente(
        List<Fuente> fuentes,
        List<object> avisos,
        Ubicacion u,
        string perfil,
        string fichero,
        string formato)
    {
        try
        {
            FileInfo info = new FileInfo(fichero);
            if (!info.Exists) return;
            if (info.Length <= 0) return;
            if (info.Length > TamanoMaximoFichero)
            {
                AnadirAviso(avisos, u.Nombre, perfil,
                    "This bookmarks file is larger than 48 MB; use “Import a file…”.");
                return;
            }

            byte[] datos = File.ReadAllBytes(fichero);

            // Las copias de Firefox pueden venir comprimidas con gzip: se
            // descomprimen aquí para que la extensión reciba JSON plano.
            if (fichero.EndsWith(".gz", StringComparison.OrdinalIgnoreCase))
            {
                datos = DescomprimirGzip(datos);
                if (datos == null) return;
            }

            Fuente f = new Fuente();
            f.Navegador = u.Nombre;
            f.Clave = u.Clave;
            f.Perfil = perfil;
            f.Ruta = fichero;
            f.Archivo = Path.GetFileName(fichero);
            f.Formato = formato;
            f.Datos = datos;
            fuentes.Add(f);
        }
        catch (UnauthorizedAccessException)
        {
            AnadirAviso(avisos, u.Nombre, perfil,
                "Windows did not allow reading this bookmarks file.");
        }
        catch (IOException)
        {
            AnadirAviso(avisos, u.Nombre, perfil,
                "The bookmarks file could not be read; the browser may be writing it.");
        }
    }

    private static void EnviarFuente(Fuente f)
    {
        string base64 = Convert.ToBase64String(f.Datos);
        int total = base64.Length == 0
            ? 1
            : (base64.Length + TamanoTrozo - 1) / TamanoTrozo;

        Dictionary<string, object> meta = new Dictionary<string, object>();
        meta["evento"] = "fuente";
        meta["id"] = IdFuente(f);
        meta["navegador"] = f.Navegador;
        meta["clave"] = f.Clave;
        meta["perfil"] = f.Perfil;
        meta["ruta"] = f.Ruta;
        meta["archivo"] = f.Archivo;
        meta["formato"] = f.Formato;
        meta["bytes"] = f.Datos.Length;
        meta["total"] = total;
        Enviar(meta);

        for (int i = 0; i < total; i++)
        {
            int inicio = i * TamanoTrozo;
            int largo = Math.Min(TamanoTrozo, Math.Max(0, base64.Length - inicio));

            Dictionary<string, object> trozo = new Dictionary<string, object>();
            trozo["evento"] = "trozo";
            trozo["id"] = IdFuente(f);
            trozo["n"] = i;
            trozo["base64"] = base64.Substring(inicio, largo);
            Enviar(trozo);
        }

        // El fichero ya viajó entero: se suelta para que una lista con varios
        // perfiles grandes no acumule todos los bytes en memoria a la vez.
        f.Datos = null;
    }

    private static string IdFuente(Fuente f)
    {
        return f.Clave + "|" + f.Ruta;
    }

    private static void AnadirAviso(
        List<object> avisos, string navegador, string perfil, string mensaje)
    {
        Dictionary<string, object> a = new Dictionary<string, object>();
        /*
         * La etiqueta "evento" es OBLIGATORIA: el cliente descarta cualquier
         * mensaje que no la traiga (app.js: "if (!msg || !msg.evento) return;").
         * Sin ella el aviso se perdía en silencio y el usuario no veía la
         * explicación de por qué su navegador no aparecía.
         */
        a["evento"] = "aviso";
        a["navegador"] = navegador;
        a["perfil"] = perfil;
        a["mensaje"] = mensaje;
        avisos.Add(a);
    }

    /* ------------------------------------------------------------- Utilidades */

    private static bool EsCarpetaIgnorada(string nombre)
    {
        return nombre.Equals("System Profile", StringComparison.OrdinalIgnoreCase)
            || nombre.Equals("Guest Profile", StringComparison.OrdinalIgnoreCase)
            || nombre.Equals("Crashpad", StringComparison.OrdinalIgnoreCase)
            || nombre.Equals("ShaderCache", StringComparison.OrdinalIgnoreCase)
            || nombre.Equals("GrShaderCache", StringComparison.OrdinalIgnoreCase)
            || nombre.Equals("BrowserMetrics", StringComparison.OrdinalIgnoreCase)
            || nombre.Equals("Snapshots", StringComparison.OrdinalIgnoreCase);
    }

    private static bool EsCopiaFirefox(string nombre)
    {
        string n = nombre.ToLowerInvariant();
        if (n == "times.json") return false;
        return n.EndsWith(".jsonlz4") || n.EndsWith(".json") || n.EndsWith(".json.gz");
    }

    private static byte[] DescomprimirGzip(byte[] datos)
    {
        try
        {
            using (MemoryStream origen = new MemoryStream(datos))
            using (GZipStream gz = new GZipStream(origen, CompressionMode.Decompress))
            using (MemoryStream destino = new MemoryStream())
            {
                byte[] buffer = new byte[64 * 1024];
                int leidos;
                while ((leidos = gz.Read(buffer, 0, buffer.Length)) > 0)
                {
                    destino.Write(buffer, 0, leidos);
                    if (destino.Length > TamanoMaximoFichero) return null;
                }
                return destino.ToArray();
            }
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static string Plataforma()
    {
        if (Path.DirectorySeparatorChar == '\\') return "win32";
        try
        {
            if (File.Exists("/usr/bin/sw_vers")) return "darwin";
        }
        catch (Exception) { }
        return "linux";
    }

    /**
     * Rutas donde cada navegador guarda sus marcadores, para el usuario actual.
     *
     * No se acepta ninguna ruta del exterior: esta lista es fija. Se incluyen
     * los canales Beta/Dev/Canary y las variantes (Opera GX, Waterfox,
     * LibreWolf) para que la detección no se quede en la versión estable.
     */
    private static List<Ubicacion> Ubicaciones()
    {
        List<Ubicacion> lista = new List<Ubicacion>();
        string home = Environment.GetEnvironmentVariable("USERPROFILE");
        if (String.IsNullOrEmpty(home)) home = Environment.GetEnvironmentVariable("HOME");
        if (String.IsNullOrEmpty(home)) home = ".";

        string plataforma = Plataforma();

        if (plataforma == "win32")
        {
            string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            string roaming = Environment.GetEnvironmentVariable("APPDATA");
            if (String.IsNullOrEmpty(local)) local = Path.Combine(home, "AppData", "Local");
            if (String.IsNullOrEmpty(roaming)) roaming = Path.Combine(home, "AppData", "Roaming");

            ChromiumWin(lista, local, "Microsoft Edge", "edge", @"Microsoft\Edge\User Data");
            ChromiumWin(lista, local, "Microsoft Edge Beta", "edge", @"Microsoft\Edge Beta\User Data");
            ChromiumWin(lista, local, "Microsoft Edge Dev", "edge", @"Microsoft\Edge Dev\User Data");
            ChromiumWin(lista, local, "Microsoft Edge Canary", "edge", @"Microsoft\Edge SxS\User Data");

            ChromiumWin(lista, local, "Google Chrome", "chrome", @"Google\Chrome\User Data");
            ChromiumWin(lista, local, "Google Chrome Beta", "chrome", @"Google\Chrome Beta\User Data");
            ChromiumWin(lista, local, "Google Chrome Dev", "chrome", @"Google\Chrome Dev\User Data");
            ChromiumWin(lista, local, "Google Chrome Canary", "chrome", @"Google\Chrome SxS\User Data");

            ChromiumWin(lista, local, "Brave", "brave", @"BraveSoftware\Brave-Browser\User Data");
            ChromiumWin(lista, local, "Brave Beta", "brave", @"BraveSoftware\Brave-Browser-Beta\User Data");
            ChromiumWin(lista, local, "Brave Nightly", "brave", @"BraveSoftware\Brave-Browser-Nightly\User Data");

            ChromiumWin(lista, local, "Vivaldi", "vivaldi", @"Vivaldi\User Data");
            ChromiumWin(lista, local, "Vivaldi Snapshot", "vivaldi", @"Vivaldi Snapshot\User Data");
            ChromiumWin(lista, local, "Yandex Browser", "yandex", @"Yandex\YandexBrowser\User Data");
            ChromiumWin(lista, local, "Chromium", "chromium", @"Chromium\User Data");
            ChromiumWin(lista, local, "Helium", "helium", @"imput\Helium\User Data");

            // Opera guarda sus datos en Roaming y su Bookmarks en la raíz.
            ChromiumWin(lista, roaming, "Opera", "opera", @"Opera Software\Opera Stable");
            ChromiumWin(lista, roaming, "Opera GX", "opera", @"Opera Software\Opera GX Stable");
            ChromiumWin(lista, roaming, "Opera Beta", "opera", @"Opera Software\Opera Beta");
            ChromiumWin(lista, roaming, "Opera Developer", "opera", @"Opera Software\Opera Developer");

            FirefoxWin(lista, roaming, "Firefox", "firefox", @"Mozilla\Firefox\Profiles");
            FirefoxWin(lista, roaming, "Waterfox", "waterfox", @"Waterfox\Profiles");
            FirefoxWin(lista, roaming, "LibreWolf", "librewolf", @"LibreWolf\Profiles");
            FirefoxWin(lista, roaming, "LibreWolf", "librewolf", @"librewolf\Profiles");
        }
        else if (plataforma == "darwin")
        {
            string soporte = Path.Combine(home, "Library", "Application Support");

            lista.Add(new Ubicacion("Google Chrome", "chrome", "chromium", Path.Combine(soporte, "Google", "Chrome")));
            lista.Add(new Ubicacion("Google Chrome Beta", "chrome", "chromium", Path.Combine(soporte, "Google", "Chrome Beta")));
            lista.Add(new Ubicacion("Google Chrome Dev", "chrome", "chromium", Path.Combine(soporte, "Google", "Chrome Dev")));
            lista.Add(new Ubicacion("Google Chrome Canary", "chrome", "chromium", Path.Combine(soporte, "Google", "Chrome Canary")));
            lista.Add(new Ubicacion("Microsoft Edge", "edge", "chromium", Path.Combine(soporte, "Microsoft Edge")));
            lista.Add(new Ubicacion("Brave", "brave", "chromium", Path.Combine(soporte, "BraveSoftware", "Brave-Browser")));
            lista.Add(new Ubicacion("Vivaldi", "vivaldi", "chromium", Path.Combine(soporte, "Vivaldi")));
            lista.Add(new Ubicacion("Chromium", "chromium", "chromium", Path.Combine(soporte, "Chromium")));
            lista.Add(new Ubicacion("Helium", "helium", "chromium", Path.Combine(soporte, "net.imput.helium")));
            lista.Add(new Ubicacion("Opera", "opera", "chromium", Path.Combine(soporte, "com.operasoftware.Opera")));

            lista.Add(new Ubicacion("Firefox", "firefox", "firefox", Path.Combine(soporte, "Firefox", "Profiles")));
            lista.Add(new Ubicacion("Waterfox", "waterfox", "firefox", Path.Combine(soporte, "Waterfox", "Profiles")));
            lista.Add(new Ubicacion("LibreWolf", "librewolf", "firefox", Path.Combine(soporte, "LibreWolf", "Profiles")));
        }
        else
        {
            string config = Path.Combine(home, ".config");

            lista.Add(new Ubicacion("Google Chrome", "chrome", "chromium", Path.Combine(config, "google-chrome")));
            lista.Add(new Ubicacion("Google Chrome Beta", "chrome", "chromium", Path.Combine(config, "google-chrome-beta")));
            lista.Add(new Ubicacion("Google Chrome Dev", "chrome", "chromium", Path.Combine(config, "google-chrome-unstable")));
            lista.Add(new Ubicacion("Chromium", "chromium", "chromium", Path.Combine(config, "chromium")));
            lista.Add(new Ubicacion("Microsoft Edge", "edge", "chromium", Path.Combine(config, "microsoft-edge")));
            lista.Add(new Ubicacion("Brave", "brave", "chromium", Path.Combine(config, "BraveSoftware", "Brave-Browser")));
            lista.Add(new Ubicacion("Vivaldi", "vivaldi", "chromium", Path.Combine(config, "vivaldi")));
            lista.Add(new Ubicacion("Yandex Browser", "yandex", "chromium", Path.Combine(config, "yandex-browser")));
            lista.Add(new Ubicacion("Opera", "opera", "chromium", Path.Combine(config, "opera")));
            lista.Add(new Ubicacion("Helium", "helium", "chromium", Path.Combine(config, "helium")));

            lista.Add(new Ubicacion("Firefox", "firefox", "firefox", Path.Combine(home, ".mozilla", "firefox")));
            lista.Add(new Ubicacion("Waterfox", "waterfox", "firefox", Path.Combine(home, ".waterfox")));
            lista.Add(new Ubicacion("LibreWolf", "librewolf", "firefox", Path.Combine(home, ".librewolf")));
        }

        return lista;
    }

    private static void ChromiumWin(
        List<Ubicacion> lista, string raiz, string nombre, string clave, string relativa)
    {
        lista.Add(new Ubicacion(nombre, clave, "chromium", Path.Combine(raiz, relativa)));
    }

    private static void FirefoxWin(
        List<Ubicacion> lista, string raiz, string nombre, string clave, string relativa)
    {
        lista.Add(new Ubicacion(nombre, clave, "firefox", Path.Combine(raiz, relativa)));
    }
}
