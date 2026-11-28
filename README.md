<div align="center">
  <img src="docs/images/gato.png" width="80" alt="Gato de DashUSS">
  <h1>DashUSS</h1>
  <p>Impresoras, funcionarios de turno y alertas de WhatsApp en una app para Windows.</p>

  [![Pruebas](https://github.com/blehgk/dashuss-desktop/actions/workflows/tests.yml/badge.svg)](https://github.com/blehgk/dashuss-desktop/actions/workflows/tests.yml)
  [![Versión](https://img.shields.io/badge/versi%C3%B3n-1.2.0-9bbba2)](https://github.com/blehgk/dashuss-desktop/releases/latest)

  **[Descargar instalador](https://github.com/blehgk/dashuss-desktop/releases/latest)** · **[Guía de instalación](docs/instalacion-windows.md)** · **[Cambios](CHANGELOG.md)**
</div>

## La aplicación

![Panel de DashUSS](docs/images/panel.png)

El panel reúne las lecturas de papel y tóner, la selección de funcionarios presentes y la conexión de WhatsApp. La barra lateral permanece visible incluso cuando todavía no hay funcionarios registrados.

- **Monitoreo:** consultas SNMP, niveles por bandeja y estados sin conexión, parciales o desconocidos.
- **Turnos:** selección de funcionarios en tiempo real y alertas dirigidas a quienes están activos.
- **WhatsApp:** vinculación por QR dentro de la app mediante Baileys y conservación de la sesión.
- **Alertas:** entregas pendientes y confirmaciones guardadas por destinatario para reintentar los fallos.
- **Vista TV:** pantalla separada con configuración de tema, columnas y tamaño.

![Configuración de impresoras](docs/images/impresoras.png)

## Instalar y usar

1. Descarga el instalador de Windows x64 desde [Releases](https://github.com/blehgk/dashuss-desktop/releases/latest).
2. Ejecuta el instalador y abre **DashUSS** desde el escritorio o el menú Inicio.
3. Configura las impresoras y los funcionarios; vincula WhatsApp escaneando el QR.
4. Selecciona en la barra lateral a quienes están de turno.

El instalador incluye Electron y Python: el equipo de uso no necesita instalar herramientas de desarrollo. Después puedes borrar el archivo del instalador. Las actualizaciones y la desinstalación conservan los datos del usuario; consulta la [guía](docs/instalacion-windows.md) para eliminarlos deliberadamente.

### Operación por turnos

La app se abre manualmente al comenzar el turno. A las **22:00 se detiene WhatsApp**, mientras el monitor puede continuar. Con la aplicación abierta, el bot vuelve solo a las **07:30 del siguiente día hábil** y ese arranque deja el turno sin funcionarios: quienes abren marcan a los suyos. El reinicio automático distingue fines de semana, no feriados. Cerrar la aplicación detiene sus servicios; no se configura inicio automático con Windows.

### Comandos de WhatsApp

| Comando | Efecto |
| --- | --- |
| `r {número} {respuesta}` | Responde al remitente de ese número y avisa al resto del turno quién respondió, a quién y qué |
| `!papel` | Devuelve el estado de papel y tóner de las impresoras |
| `a close` | Cierra el bot |

La ventana abre maximizada con controles de ventana; **F11** alterna pantalla completa y **Esc** permite salir de ella.

## Desarrollo

Requiere Node.js **22 o superior**. En Windows:

```powershell
npm ci
npm run prepare:python
npm start
```

También puedes ejecutar `install.bat` para preparar el entorno de desarrollo. Los datos de la aplicación instalada se guardan por separado, en `%APPDATA%\DashUSS`.

| Comando | Resultado |
| --- | --- |
| `npm start` | Abrir la app Electron |
| `npm run start:cli` | Iniciar los servicios sin la ventana Electron |
| `npm test` | Pruebas de Node.js |
| `work\python\python.exe -m unittest discover -s test -p test_monitor.py` | Pruebas del monitor con Python incluido |
| `npm run dist:win` | Generar el instalador Windows x64 en `dist/` |
| `npm run dist:portable` | Generar la distribución portable |
| `npm run pack:win` | Generar la carpeta ejecutable para comprobar el empaquetado |

GitHub Actions ejecuta las pruebas de Node.js y Python en cada cambio de `main` y en las propuestas de cambio. Al subir un tag `v*`, el workflow **Instalador** compila el `.exe` en Windows y lo adjunta a la release.

## Organización

| Carpeta | Responsabilidad |
| --- | --- |
| `src/desktop/` | Ventanas Electron y control de servicios |
| `src/features/dashboard/` | Panel, vista TV y servidor HTTP local |
| `src/features/bot/` | Conexión Baileys y mensajes de WhatsApp |
| `src/features/monitor/` | Consultas SNMP y generación de alertas |
| `src/core/` | Configuración, almacenamiento y utilidades compartidas |
| `scripts/` | Preparación de Python y herramientas de desarrollo |
| `test/` | Pruebas de comportamiento |
| `docs/` | Instalación, decisiones y referencias técnicas |

El servidor del panel escucha únicamente en `127.0.0.1`. Los teléfonos, sesiones de WhatsApp, registros y estados generados no se incluyen en el repositorio ni en el instalador.

## Validación y límites

Se han comprobado las pruebas automatizadas y la instalación, reinstalación y desinstalación en Windows. La conexión con un teléfono real y las lecturas de las impresoras requieren una comprobación en la red de uso. Las capturas usan niveles y funcionarios de ejemplo; no acreditan conectividad con las impresoras.

El instalador todavía no tiene firma digital. Baileys utiliza la conexión de dispositivos vinculados de WhatsApp y no es la API oficial de WhatsApp Business.

Más información: [aplicación Electron](docs/electron.md) · [correcciones de fiabilidad](docs/correcciones-1.0.2.md) · [guía para desarrollo](claude.md).

