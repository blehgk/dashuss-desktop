# Guía de desarrollo de DashUSS

DashUSS es una aplicación Electron para Windows con panel local, monitor SNMP en Python y conexión WhatsApp mediante Baileys. Consulta [README.md](README.md) para uso y comandos, y [CHANGELOG.md](CHANGELOG.md) para cambios de versión.

## Reglas del proyecto

- Reutilizar el código existente y las bibliotecas estándar. El servidor HTTP usa Node.js y el monitor usa sockets de Python; no añadir un framework web o una dependencia SNMP para reemplazarlos sin una necesidad concreta.
- Mantener los servicios HTTP limitados a `127.0.0.1`; validar entradas, origen y autorización de las escrituras. Electron mantiene aislamiento de contexto y el navegador no accede directamente a Node.js.
- No guardar teléfonos, credenciales de WhatsApp, estados generados ni registros en Git. Tampoco incluirlos al empaquetar.
- Conservar la escritura atómica y la recuperación de JSON. Una entrega confirmada se registra por destinatario; un fallo debe mantenerla pendiente.
- No convertir una lectura SNMP desconocida en un porcentaje inventado. Validar respuesta, identificador de solicitud, OID y origen.
- Los funcionarios abren la app manualmente. El corte de WhatsApp a las 22:00 es intencional, incluso si el monitor continúa. Cerrar la app detiene sus servicios.
- Abrir maximizada con controles de ventana. Mantener la barra de funcionarios visible cuando está vacía y permitir seleccionar el turno en tiempo real.
- La interfaz usa fondos neutros oscuros, acentos contenidos, tipografía local y el gato del cotizador. Evitar espacios desperdiciados y desplazamiento innecesario sin bloquear contenido que necesite desplazarse.
- Al cambiar recursos del panel, actualizar su versión de caché. Inspeccionar el resultado visual de cambios importantes.

## Componentes

- `src/desktop/main.js`: ventanas, directorios de usuario y ciclo de vida de la aplicación.
- `src/features/dashboard/server.js`: archivos del panel y API local.
- `src/features/dashboard/public/`: interfaz principal y vista TV.
- `src/features/bot/whatsapp.js`: sesión Baileys, comandos y servicio local de alertas.
- `src/features/monitor/monitor.py`: consultas y procesamiento SNMP.
- `src/core/config/` y `src/core/storage/`: plantillas y configuración; los datos instalados viven en `%APPDATA%\DashUSS`.
- `launcher.js`: alternativa sin interfaz Electron.

## Verificación y distribución

Ejecutar `npm test` y `python -m unittest discover -s test -p test_monitor.py` con Python disponible; en Windows también sirve `work\python\python.exe` después de `npm run prepare:python`.

El instalador se genera con `npm run dist:win`. Incluye Electron y Python, usa un asistente NSIS por usuario y conserva los datos al desinstalar. La distribución portable se genera con `npm run dist:portable`. La configuración de empaquetado está en `package.json`; no eliminar sus exclusiones de datos privados.

Las pruebas automatizadas no sustituyen la vinculación con un teléfono real ni las consultas a impresoras en la red de destino. No afirmar que esas conexiones se han verificado si no hay evidencia.
