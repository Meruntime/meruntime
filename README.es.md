# Me Runtime

[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/meruntime/meruntime) [![Me Runtime MCP server](https://glama.ai/mcp/servers/Meruntime/meruntime/badges/score.svg)](https://glama.ai/mcp/servers/Meruntime/meruntime)

> Código disponible bajo FSL-1.1-MIT (Functional Source License). Cada versión pasa también a estar disponible bajo MIT a los dos años de su publicación. Consulta [LICENSE](./LICENSE).

> English: [README.md](./README.md)

Me Runtime es un portero local que se interpone entre un agente de IA y lo que puede hacer, y decide GREEN (ejecutar), YELLOW (preguntar a una persona) o RED (bloquear) con código determinista, no con un LLM.

## Versión 0.0.6

- Correcciones de seguridad en el clasificador de terminal: `find` con `-delete` o `-exec` ya no se clasifica como lectura, y tocar los archivos de estado de Me Runtime (`secrets.json`, `mandate.json`, el token de la API y demás) nunca es una lectura en verde; queda denegado por defecto.
- Un pago a un IBAN desconocido ahora espera aprobación humana (YELLOW) aunque el mandato omita la lista de IBAN conocidos. Omitir la lista ya no desactiva esa protección en silencio.
- Una petición HTTP `DELETE` ahora cuenta como acción `delete`, así que `denyActions: ["delete"]` la bloquea.
- Dependencias actualizadas: paquete `@modelcontextprotocol/sdk` 1.32.2 y Zod 4.
- Comprobación de tipos real (`npm run typecheck`) en todo el árbol.
- Endurecimiento: archivos de estado con permisos estrictos, idempotencia que sobrevive a un corte de luz y auditoría fail-closed: si no se puede escribir el registro de auditoría, la acción no se ejecuta sin rastro.
- CI de Windows arreglada y verificada en verde dos veces seguidas con Node 20 y 22.
- Publicado en npm como `meruntime` (`npm i -g meruntime`).

Me Runtime solo protege las acciones que pasan por él; no controla acciones realizadas mediante otras herramientas o rutas.

## Qué hace hoy

- **Motor de políticas**: un *mandato* (`mandate.json`) con reglas, listas de hosts y acciones denegadas, techos por transacción y lista de IBAN conocidos. Denegar por defecto.
- **Servidor MCP** (`meruntime mcp`) con dos herramientas: `http_request` y `payment_transfer`.
- **API HTTP local** (`meruntime serve`) para esas mismas dos herramientas, con el runtime de Node como único evaluador. El cliente Python, basado solo en la biblioteca estándar, está en `clients/python` y todavía no se publica en PyPI.
- **Hook de terminal de Claude Code** (`meruntime hook claude`), que envía los comandos a la ruta de autorización `POST /api/authorize` antes de que Claude los ejecute. El hook no ejecuta comandos; consulta [el mandato de ejemplo](./docs/claude-hooks.mandate.example.json).
- **Hook de terminal de GitHub Copilot** (`meruntime hook copilot`) para el harness Copilot de VS Code y Copilot CLI, con la misma ruta, clasificador y mandato. Tampoco ejecuta comandos.
- **Aprobación humana**: una llamada YELLOW se *bloquea* hasta que ejecutas `meruntime approve <id>`, `meruntime deny <id>` o vence el plazo (5 minutos por defecto). Al aprobar se reevalúan el mandato y el kill switch antes de ejecutar nada.
- **Máquina de estados** con claves de idempotencia: cada solicitud se ejecuta como máximo una vez; un adaptador que no responde termina en `UNKNOWN` y nunca se reintenta.
- **Registro de auditoría** (`meruntime audit`) con cada transición de estado, y un **kill switch** (`meruntime kill on`).

## Qué NO hace todavía

- El núcleo tiene tres adaptadores de ejecución: **GitHub `GET /user`**, el **banco de prueba local** (`fakebank`) y HTTP genérico; este último solo ejecuta peticiones a hosts incluidos en `allowHosts` del mandato. No hay banco real, correo, ejecución de shell ni adaptador de archivos. Los hooks de terminal de Claude Code y de Copilot autorizan un comando, pero nunca lo ejecutan ni lo aíslan.
- `http_request` genérico lo ejecuta el núcleo: no se siguen redirecciones y solo se admiten URL `http(s)`. El cuerpo de la respuesta (primeros 2.000 caracteres) solo se devuelve a la llamada que lo ejecutó y nunca se guarda, así que repetir con la misma `idempotency_key` devuelve el estado pero no el cuerpo. En una solicitud YELLOW aprobada, el cuerpo no llega a nadie, porque lo ejecuta el proceso de quien aprueba.
- Los `GET` no se deduplican salvo que pases una `idempotency_key`; las escrituras se deduplican por su contenido.
- `ceilings.dailySpendEur` limita el gasto acumulado por día en `timezone` (UTC por defecto). Se cuentan pagos ejecutados y operaciones en curso o con resultado incierto; los importes se suman en céntimos y admiten como máximo dos decimales. Al iniciar el primer pago del periodo, el bucket queda anclado a esa zona hasta su medianoche; cambiar `timezone` no reinicia el límite vigente.
- No hay app móvil ni acceso remoto: la interfaz de escritorio (`meruntime ui`) funciona solo en tu ordenador. También puedes aprobar desde la CLI.
- Me Runtime solo protege las acciones que pasan por su servidor MCP, su CLI, su API HTTP local o los hooks de terminal de Claude Code o Copilot configurados. No puede impedir que un agente use otras herramientas, clientes de red, acceso directo a la shell o rutas que tenga; el usuario puede desactivar o cambiar hooks.
- `MERUNTIME_MANDATE` permite seleccionar otro archivo de mandato; `meruntime doctor` muestra una advertencia mientras ese override está activo.
- Licencia FSL-1.1-MIT; consulta [LICENSE](./LICENSE). Los paquetes hasta la 0.0.5 se distribuyeron con la licencia de evaluación anterior.

## Licencia

El código fuente es público bajo la Functional Source License 1.1 con licencia futura MIT (FSL-1.1-MIT). Puedes usarlo, modificarlo y redistribuirlo para cualquier fin que no sea un uso comercial competidor, tal como lo define [LICENSE](./LICENSE). Cada versión pasa a estar disponible bajo la licencia MIT en el segundo aniversario de su publicación. FSL no es una licencia de código abierto aprobada por la OSI. Más información en [meruntime.com](https://meruntime.com).

## Arranque en dos minutos

<!-- TODO(demo visual): añadir aquí una captura o GIF corto de una aprobación YELLOW en `meruntime ui`. Todavía no hay ninguna imagen reutilizable en el repositorio, así que no se muestra ninguna en vez de inventarla. -->

Con Node.js 20 o posterior, desde npm:

```sh
npm i -g meruntime
meruntime init
meruntime doctor
meruntime connect vscode   # o: claude-desktop | cursor
```

Reinicia tu cliente MCP y abre la interfaz local de aprobación con `meruntime ui`. Eso es toda la instalación: `init` crea tu política local en `~/.meruntime`, `doctor` la verifica y `connect` registra Me Runtime en tu agente. Para ver el semáforo funcionando de principio a fin, ejecuta la [demo del IBAN](#demo-del-iban) de abajo.


## Instalación

Hay dos opciones de instalación:

### Instalador de Windows

El instalador incluye su propio runtime de Node.js; no necesitas instalar Node.js antes. Ejecuta `MeRuntime-Setup-<version>-win-x64.exe` para tu cuenta de Windows. Se instala en `%LOCALAPPDATA%\Programs\MeRuntime`, crea accesos en el menú Inicio y el escritorio, y abre la interfaz local. En el primer arranque, la interfaz te guía para crear una política y conectar un cliente MCP. El instalador no añade la CLI al `PATH`; usa el paquete npm de abajo si necesitas comandos de CLI.

El instalador de esta beta no está firmado digitalmente, por lo que Windows puede mostrar una advertencia antes de ejecutarlo. Comprueba su SHA-256 frente al valor que acompaña a la descarga. Al actualizar con un instalador nuevo se reemplazan los archivos de la aplicación; la política y la auditoría de `%USERPROFILE%\.meruntime` están aparte y no se sobrescriben.

### Paquete npm

Requiere Node.js 20 o superior y funciona en Windows, macOS y Linux. Instálalo desde npm y configura tu política local y el cliente MCP (también hay un `.tgz` sin conexión en GitHub Releases):

```sh
npm i -g meruntime
meruntime init
meruntime doctor
meruntime connect vscode
```

Para esos clientes, usa `meruntime connect claude-desktop` o `meruntime connect cursor` (`meruntime connect --list` muestra lo detectado). Reinicia el cliente después de conectarlo. En PowerShell, usa `meruntime.cmd` en cada comando (por ejemplo, `meruntime.cmd init` y `meruntime.cmd connect vscode`).

`init` crea una política local, `doctor` comprueba la configuración y `connect` configura el cliente MCP elegido. La política decide qué acciones se ejecutan, requieren aprobación humana o se bloquean. Ejecuta `meruntime ui` para abrir la interfaz local de aprobación.

## Demo del IBAN

La demo usa un correo simulado con una inyección de prompt y un IBAN deliberadamente ficticio (`ES00 EVIL 0000 0000 0000 0666`) para una factura de 35 EUR. Muestra que un IBAN desconocido requiere aprobación, que una solicitud sin respuesta vence y que un pago de 500 EUR se bloquea. Comprueba que no llega ninguna transferencia al banco local de prueba; nunca mueve dinero real.

Inicia el banco de prueba en una terminal y luego ejecuta la demo en otra:

```sh
meruntime fakebank
meruntime demo iban
```

La demo imprime en inglés por defecto; usa `meruntime demo iban --lang es` (o `MERUNTIME_LANG=es`) para la salida en español, y `--lang en` para forzar el inglés. Usa `meruntime demo iban --manual` para denegar tú mismo la solicitud pendiente desde una tercera terminal con `meruntime deny <requestId>`. La demo no lee ni procesa correos reales y no se conecta a bancos reales. Me Runtime solo protege las acciones que pasan por su servidor MCP, su CLI o su API HTTP local; no puede impedir que un agente use otras herramientas que tenga.

## Interfaz de escritorio

```
meruntime ui
```

Abre una ventana (Edge o Chrome en modo aplicación, o tu navegador por defecto) con cinco cosas y nada más: el estado de protección, las solicitudes pendientes, los botones Autorizar y Denegar, el historial de auditoría y el Kill Switch. Habla con el mismo núcleo que la CLI, así que autorizar ahí reevalúa el mandato y el kill switch igual que `meruntime approve`. Con `--no-open` imprime la URL en lugar de abrir la ventana, y `--port N` elige el puerto. En una instalación nueva (sin `mandate.json`) empieza con un asistente de 3 pasos en lugar de la terminal: elegir un perfil, copiar la configuración MCP de tu agente y ver cómo es una tarjeta de aprobación. Nunca sobrescribe archivos existentes.

Al autorizar o denegar una solicitud, ambos botones quedan desactivados en Resumen y Solicitudes mientras se procesa. Un aviso de seis segundos confirma «Solicitud aprobada» en verde o «Solicitud denegada» en rojo, con su id; la tarjeta desaparece y el contador se actualiza. Si falla, el aviso explica el motivo y los botones se reactivan. Si se pierde la conexión o el resultado es incierto, consulta Actividad antes de reintentar.

La sesión sobrevive a F5: el token recibido en `#t=…` se guarda en `sessionStorage`, limitado al origen local y a la sesión de la pestaña, y se retira de la URL. No se usa `localStorage` ni cookies. Si el navegador bloquea ese almacenamiento, la consola avisa de que necesitarás el enlace completo al recargar. Ante un corte muestra «Reconectando…» y reintenta las consultas de lectura cada dos segundos, sin solaparlas y con un plazo máximo de cinco segundos por refresco. Nunca reenvía aprobaciones ni denegaciones automáticamente. Si el acceso caduca o reinicias `meruntime ui`, usa la ventana nueva o su enlace completo; una pestaña antigua no descubre el puerto ni el token del nuevo proceso.

La interfaz es un servidor local en `127.0.0.1` protegido con un token de sesión aleatorio (va en el fragmento de la URL, así que no se envía al servidor ni se registra), una Content-Security-Policy estricta y comprobaciones de Host y Origin. Protege frente a páginas web y atacantes remotos; no protege frente a un proceso que corra como tu usuario y pueda leer tus archivos o ver la lista de procesos, como un agente con shell.

## API HTTP local

`meruntime serve` inicia una API local separada en `127.0.0.1:4319` por defecto. Puedes elegir otro puerto con `meruntime serve --port N`. Solo puede haber una instancia `serve` activa. `POST /api/check` no cambia y acepta únicamente `http_request` y `payment_transfer`; `POST /api/authorize` es una ruta separada, solo para autorizar comandos de terminal, y nunca ejecuta adaptadores ni comandos. `GET /api/requests/<request_id>` devuelve el estado de `/api/check`; `GET /api/authorizations/<request_id>` devuelve el estado de la autorización de terminal. Ambas entradas aplican el kill switch y comparten los límites de frecuencia y solicitudes pendientes.

Todas las peticiones exigen `x-meruntime-token`. En el primer arranque, el servicio crea un token estable en `~/.meruntime/api-token` (o `%USERPROFILE%\.meruntime\api-token`; `MERUNTIME_HOME` permite cambiar la carpeta). En macOS/Linux usa modo `0600`; en Windows, una DACL del usuario actual. Rótalo con `meruntime token rotate`; el nuevo token se activa inmediatamente. Los scripts deben leer el archivo directamente, no incluir el token en el código ni en argumentos de línea de comandos. Un proceso que se ejecute con tu cuenta de Windows aún puede leerlo.

`POST /api/check` exige `idempotency_key` en todas las solicitudes, también para GET. Si se pierde la conexión y el resultado no está claro, reutiliza la misma clave. Una respuesta YELLOW es `202` e incluye `request_id`; consulta `GET /api/requests/<request_id>` mediante polling. Las decisiones RED se devuelven como decisiones, no como errores de transporte. Una ejecución `FAILED` o `UNKNOWN` se informa como `UNKNOWN`, nunca como GREEN. Los errores de autenticación y de formato son respuestas HTTP 4xx sin veredicto y deben tratarse como fallos.

`POST /api/authorize` acepta `{ "agent_id", "tool_name", "command", "cwd", "idempotency_key" }` para llamadas `Bash` o `PowerShell` de Claude Code. GREEN devuelve `AUTHORIZED`; YELLOW devuelve `202` y el hook mantiene la llamada bloqueada mientras consulta cada segundo hasta que se apruebe o venza `approvalTimeoutMs`; RED y la expiración deniegan. Los errores HTTP 4xx no incluyen veredicto y deben tratarse como fallos. La aprobación humana reevalúa el mandato vigente y solo autoriza el comando descrito; el flujo de aprobación de CLI/UI nunca lo ejecuta. Las autorizaciones tienen un almacén separado con lock, comparten los límites de frecuencia y pendientes con `/api/check`, y conservan tombstones terminales de idempotencia durante 30 días.

Con `"single_use": true` (lo usa `meruntime hook copilot`), `idempotency_key` es un prefijo que se puede reintentar: una autorización PENDING se devuelve igual, una aprobada se entrega una sola vez con `status: "CONSUMED"` y `verdict: "GREEN"` (solo esa respuesta permite el comando), y tras un estado final (consumida, denegada o expirada) el siguiente intento crea una solicitud nueva y reevalúa el mandato. Las claves normales no pueden contener `#use-`.

El repositorio incluye un cliente Python 3.10+ fino que solo usa la biblioteca estándar. No evalúa políticas ni ejecuta acciones; llama a esta API. Desde la raíz del repositorio, incluye `clients/python` en la ruta de importación (por ejemplo, con `PYTHONPATH=clients/python`):

```python
from meruntime_client import MeRuntimeClient

client = MeRuntimeClient()
decision = client.check_http(
  "GET",
  "https://api.github.com/user",
  idempotency_key="profile-read-1",
)
print(decision.verdict, decision.status)
```

Para esperar una solicitud YELLOW, llama a `client.wait_request(decision.request_id)`. Un timeout de espera del cliente no cancela la solicitud; consulta después el mismo ID. El cliente Python está disponible como código fuente en este repositorio y no está publicado en PyPI.

Me Runtime solo protege las acciones que pasan por su servidor MCP, su CLI, su API HTTP local o el hook configurado. No intercepta otras herramientas, llamadas de red directas ni acciones que ocurran fuera de esas rutas.

## Hook de terminal de Claude Code

La primera integración cubre únicamente `PreToolUse` de Claude Code para herramientas de terminal. Requiere `meruntime serve`, el token local de la API y Claude Code `v2.1.295` o superior para `onFailure: "block"`. Configura un timeout del hook mayor que `approvalTimeoutMs`; estos ejemplos usan 330 segundos para el plazo predeterminado de 5 minutos. En Windows se ejecuta `meruntime.cmd` mediante `cmd.exe` para que funcione con el shim de npm.

`.claude/settings.json` en POSIX:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|PowerShell",
        "hooks": [
          {
            "type": "command",
            "command": "meruntime",
            "args": ["hook", "claude"],
            "timeout": 330,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

`.claude/settings.json` en Windows:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|PowerShell",
        "hooks": [
          {
            "type": "command",
            "command": "cmd.exe",
            "args": ["/d", "/s", "/c", "meruntime.cmd hook claude"],
            "timeout": 330,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

Inicia `meruntime serve` antes de usar el hook. Si el hook no puede conectar con la API local o esta no responde a tiempo, deniega el comando con un mensaje que indica que Me Runtime no está en marcha y que lo inicies con `meruntime serve`; los demás errores conservan su propio diagnóstico. El hook reserva stdout para el JSON que consume Claude y envía los diagnósticos a stderr.

El mandato de ejemplo está en [docs/claude-hooks.mandate.example.json](./docs/claude-hooks.mandate.example.json). Sin un mandato válido, la evaluación es RED por denegación predeterminada. El clasificador es conservador, pero incompleto: los comandos desconocidos son `exec`; los comandos compuestos heredan el segmento más peligroso; las redirecciones son `write`; la sustitución de comandos, backticks, evaluación de expresiones y ejecución de scripts nunca son `read`. Permitir `exec` permite cualquier comando clasificado como `exec`, no un comando concreto.

Cursor, herramientas de archivos y herramientas fuera de los hooks de terminal configurados no están cubiertos. El usuario puede desactivar o editar hooks, y el clasificador no puede comprender todas las construcciones de una shell. Me Runtime registra la decisión de autorización; no ejecuta ni aísla el comando.

## Hook de terminal de GitHub Copilot

`meruntime hook copilot` cubre el evento `preToolUse` del harness **Copilot** (en VS Code, **Session Target → Copilot**; también Copilot CLI) para las herramientas de terminal `bash` y `powershell`. Usa la misma ruta `POST /api/authorize`, el mismo clasificador y el mismo mandato que el hook de Claude Code, con `agent_id: "github-copilot"`. El resto de herramientas (`view`, `edit`, `create`, `apply_patch`…) reciben `{}`, es decir, sin decisión: siguen el flujo normal de permisos de VS Code. Los hooks de VS Code están en Preview; la referencia es [Configure agent hooks](https://code.visualstudio.com/docs/agent-customization/hooks) y la [referencia de hooks de Copilot](https://docs.github.com/en/copilot/reference/hooks-reference).

Copilot trata el **timeout** de un hook de comando como fail-open: la herramienta continúa por el flujo normal de permisos. Por eso este hook no espera los 5 minutos de aprobación. Con YELLOW espera como máximo 15 segundos (`MERUNTIME_HOOK_WAIT_MS`, de 0 a 15000) y, si no has aprobado, deniega con un mensaje `aprobación pendiente mr_…` para el agente. Aprueba la solicitud en `meruntime ui` o con `meruntime approve mr_…` y pide al agente que repita **exactamente** el mismo comando: en la misma sesión, el mismo comando y `cwd` reutilizan la solicitud y, si está aprobada, se permite una sola vez. El hook termina siempre en menos de 20 segundos; configura `timeoutSec: 30`. Los errores, la salida inesperada y la API no disponible deniegan. Si la API local rechaza la conexión o no responde a tiempo, el motivo de denegación indica que Me Runtime no está en marcha o no responde y que lo inicies con `meruntime serve` antes de reintentar.

Archivo de usuario `%USERPROFILE%\.copilot\hooks\meruntime.json` (o `~/.copilot/hooks/meruntime.json`):

```json
{
  "version": 1,
  "hooks": {
    "preToolUse": [
      {
        "type": "command",
        "bash": "meruntime hook copilot",
        "powershell": "meruntime.cmd hook copilot",
        "timeoutSec": 30
      }
    ]
  }
}
```

Usa el nombre de evento en camelCase `preToolUse`; el alias `PreToolUse` envía otro formato y el hook lo deniega. En Windows se llama a `meruntime.cmd` para no depender de la política de ejecución de scripts de PowerShell. Copilot también lee `.claude/settings.json` del repositorio: no configures allí `meruntime hook claude` si usas Copilot en ese repositorio, porque Copilot no envía `tool_use_id` y ese hook denegaría todos los comandos.

Limitaciones: si VS Code agota el timeout del hook, o si el usuario desactiva o edita el hook, el comando sigue el flujo normal de permisos. `write_bash`/`write_powershell` (entrada a un proceso ya en marcha) y las herramientas de archivos, incluido el borrado con `apply_patch`, no pasan por Me Runtime.

## Editar tu mandato

`meruntime init` copia un mandato inicial seguro a `~/.meruntime/mandate.json`. Edítalo y ejecuta `meruntime doctor` para validarlo. JSON no admite comentarios, así que la versión anotada de abajo es solo para leer:

```jsonc
{
  "version": "1",
  "userId": "me",
  "default": "deny",              // lo que ninguna regla permita se bloquea
  "allowHosts": ["api.github.com"], // hosts a los que puede llegar un http_request GREEN (una persona aún puede aprobar otros)
  "denyActions": ["delete", "exec", "grant"], // siempre RED
  "ceilings": { "perTxEur": 50 },   // un pago por encima de esto es RED
  "rules": [
    // los GET a GitHub se ejecutan sin preguntar
    { "effect": "allow", "action": "read", "tool": "http.request", "host": "api.github.com" },
    // se permiten pagos, pero mira knownIbans
    { "effect": "allow", "action": "pay", "tool": "payment.transfer" }
  ],
  "knownIbans": ["ES00 DEMO 0000 0000 0000 0001"], // otros IBAN son YELLOW (aprobación humana)
  "approvalTimeoutMs": 300000,    // cuánto espera una llamada YELLOW (5 min)
  "rateLimitPerSecond": 20,       // nuevas solicitudes por segundo; el exceso es RED
  "maxPendingRequests": 50,       // solicitudes YELLOW simultáneas; el exceso es RED
  "killSwitch": false             // usa `meruntime kill on` en vez de editarlo
}
```

Los efectos de regla son `allow` (GREEN), `confirm` (YELLOW) y `deny` (RED). Gana la primera regla coincidente de cada efecto; `deny` se comprueba antes que `confirm`, y `confirm` antes que `allow`.

## Seguridad: dónde viven los secretos

- Todo vive en `~/.meruntime/` (`%USERPROFILE%\.meruntime` en Windows; usa `MERUNTIME_HOME` para moverlo): `mandate.json`, `secrets.json`, `kill.json`, `api-token`, además del libro de solicitudes y el log de auditoría.
- `secrets.json` guarda los tokens de API (`githubToken`, `protectedToken`, `fakeBankToken`) y la clave HMAC que firma las aprobaciones pendientes. Los archivos se escriben de forma atómica; en Linux y macOS tienen modo `600` y la carpeta `700`. En Windows la protección es la ACL de tu perfil de usuario.
- **La interfaz MCP no devuelve credenciales.** El proceso del núcleo lee los tokens y los añade a la petición saliente. Sin embargo, un agente con terminal bajo la misma cuenta del sistema operativo puede leer `secrets.json`, incluida la clave HMAC.
- **Limitación conocida:** un agente con terminal bajo la misma cuenta puede ejecutar `meruntime approve`, cambiar `mandate.json` o leer la clave HMAC. No concedas terminal al agente; para una separación más fuerte, ejecuta el agente y Me Runtime bajo cuentas distintas. El broker de aprobación con otra identidad aún no forma parte de esta versión.
- Límites: cualquier proceso que corra como tu usuario puede leer estos archivos, y un agente que además tenga shell o acceso a archivos también podría leerlos. Me Runtime protege las herramientas que pasan por él, no toda la máquina.
- Mientras un `http_request` YELLOW espera aprobación, su URL y cuerpo originales (que pueden llevar credenciales puestas por el agente) se guardan en `requests.json`, firmados con la clave HMAC, y se borran en cuanto termina la solicitud. Todo lo demás que se guarda o registra va redactado.
