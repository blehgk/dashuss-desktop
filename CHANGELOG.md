# Cambios

## 1.2.0

- El panel de monitoreo ya no muestra el resumen de impresoras (Online/Offline/Atención) ni su botón.
- Al responder con `r {número}`, el resto de los funcionarios de turno recibe un aviso con quién respondió, a qué remitente y qué respondió.
- Con la app abierta, el bot que se detiene a las 22:00 vuelve solo a las 07:30 del siguiente día hábil (lunes a viernes).
- Ese arranque deja el turno sin funcionarios, porque quienes abren no son quienes cerraron.

## 1.1.1

- Plantillas sin contactos ni impresoras de la institución; ejemplos de teléfonos sintéticos y capturas con datos de demostración.
- Alertas locales autenticadas mediante un token temporal compartido entre bot y monitor.
- Foco visible en configuración TV, diálogos manejables con teclado y avisos/selección de turno accesibles.
- Fondo oscuro para los estados sin QR de WhatsApp.

## 1.1.0

- Instalador Windows x64 con Electron y Python incluidos, accesos directos y desinstalación desde Windows.
- Interfaz en negro/gris neutros, gato del cotizador, tipografía local y controles de ventana integrados.
- Navegación compacta y herramientas de impresoras alineadas sobre la tabla.
- Barra de funcionarios siempre visible para seleccionar el turno.
- Corrección del corte de las 22:00 tras suspensión y cierre con tiempo máximo.
- Lecturas SNMP verificadas y estados parciales o desconocidos sin porcentajes inventados.
- Entregas pendientes en segundo plano, confirmaciones persistentes por destinatario y recuperación de JSON.
- Formularios que conservan el estado ante fallos de guardado; protección de escrituras del panel local.

Instalación, reinstalación y desinstalación comprobadas en una carpeta de prueba. El instalador no tiene firma digital. La vinculación con teléfono y la consulta a impresoras en su red siguen requiriendo validación en el equipo de uso.

## 1.0.2

Correcciones de fiabilidad, turnos, formularios y protocolo SNMP. Ver [detalle](docs/correcciones-1.0.2.md).

## 1.0.1

Operación manual por turnos, historial de alertas, consulta nueva al monitor y persistencia de entregas.

## 1.0.0

Aplicación Electron con QR dentro de la ventana, servicios separados y distribución portable Windows.
