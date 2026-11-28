# Instalar DashUSS en Windows

Distribuir `DashUSS-1.2.0-Instalador-Windows.exe`, descargado desde [Releases](https://github.com/blehgk/dashuss-desktop/releases/latest), a los equipos Windows de 64 bits. Incluye la aplicación, Electron y Python; el equipo de destino no necesita Node, npm ni una instalación de Python. La instalación no descarga componentes. WhatsApp requiere conexión a Internet y las impresoras deben ser accesibles en la red con SNMP habilitado.

## Instalación

1. Ejecutar el instalador y seguir el asistente en español. Se instala para el usuario actual, sin solicitar privilegios de administrador.
2. Elegir la carpeta o conservar la ubicación propuesta. Se crean accesos en el Escritorio y el menú Inicio con el gato del cotizador.
3. Abrir DashUSS. Configurar las impresoras y funcionarios del equipo, marcar quienes están de turno y vincular WhatsApp mediante el QR.
4. El archivo del instalador puede borrarse o conservarse como respaldo. La aplicación instalada no depende de él ni del repositorio.

No se activa el inicio con Windows: quien llega al turno abre la app. WhatsApp termina a las 22:00 y, si la app queda abierta, vuelve solo a las 07:30 del siguiente día hábil sin funcionarios de turno marcados.

## Actualizar

Cerrar DashUSS y ejecutar el instalador de la nueva versión con el mismo usuario. Conserva la configuración, funcionarios e información de vinculación en `%APPDATA%\DashUSS`, independientemente de la carpeta de instalación. Antes de cambiar de PC o hacer un respaldo, cerrar la app y copiar ese directorio completo a un destino seguro. Contiene datos personales y credenciales de WhatsApp; no distribuirlo con el instalador.

## Antivirus corporativo (Sophos Lockdown)

En equipos administrados, Sophos Endpoint puede bloquear la descarga o el arranque con el evento **"Comportamiento malicioso 'Lockdown' evitado en Monitor de impresoras y alertas de WhatsApp"**. Es la mitigación *Application Lockdown* de Intercept X: corta aplicaciones que lanzan otro proceso capaz de ejecutar código, y DashUSS lanza el proceso de WhatsApp y el monitor de Python desde su propia carpeta. La firma de código no evita esa detección porque no evalúa reputación.

La única salida en un equipo con políticas es que el área de TI agregue exclusiones en Sophos Central:

- Proceso: `%LOCALAPPDATA%\Programs\DashUSS\DashUSS.exe` y sus procesos hijos.
- Ruta: `%LOCALAPPDATA%\Programs\DashUSS\**` (instalación) y `%APPDATA%\DashUSS\**` (datos y sesión).
- Archivo: el instalador `DashUSS-<versión>-Instalador-Windows.exe` durante la instalación.

Sin esa exclusión, el equipo puede descargar el instalador pero Sophos cancelará el arranque de la app y de sus servicios.

## Desinstalar

Desde Configuración de Windows → Aplicaciones → DashUSS → Desinstalar. Se retiran la aplicación y sus accesos directos. La configuración y sesión se conservan para una posible reinstalación; no se borran silenciosamente.

Para un retiro definitivo, desvincular el equipo en WhatsApp desde el teléfono y, después de cerrar y desinstalar DashUSS, eliminar expresamente `%APPDATA%\DashUSS`. Respaldar primero los datos que se necesiten conservar. Eliminar los archivos locales por sí solo no sustituye la desvinculación desde WhatsApp.

## Distribución y firma

El instalador actual no lleva firma digital. Windows puede mostrar una advertencia de editor desconocido. Una distribución pública con editor verificado requiere un certificado de firma de código o un servicio de firma y su configuración en el proceso de publicación; no se debe afirmar que el paquete está firmado mientras no lo esté.

## Generar paquetes

`npm run dist:win` crea el instalador NSIS x64. `npm run dist:portable` conserva la alternativa portable. Ambos incluyen el Python embebido verificado y excluyen los datos locales de operarios, sesiones, estados y registros de entrega. `npm run pack:win` produce la carpeta de aplicación para comprobaciones previas.
