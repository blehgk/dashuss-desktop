# Revisión tecnológica de DashUSS

Fecha: 1 de octubre de 2026. Evaluación para una instalación local en Windows con seis impresoras configuradas y dos vistas del panel. Las recomendaciones son decisiones para este proyecto, no una clasificación universal de tecnologías.

| Área | Opción evaluada | Decisión y motivo |
| --- | --- | --- |
| WhatsApp | Baileys | Migración preparada en la propuesta #1. Elimina Chromium. Requiere volver a vincular y validar con el número real. |
| Monitor HTTP | urllib.request en lugar de requests | Aplicado: el monitor hace un único POST local de JSON, por lo que la biblioteca estándar cubre la necesidad sin instalar otro paquete. requests sigue siendo una opción útil para clientes HTTP más complejos. |
| Programación de consultas | reloj monotónico en lugar de schedule | Aplicado: solo existe un trabajo periódico de 10 minutos. Se programa sin depender de ajustes de la hora del sistema y sin una dependencia adicional. |
| Servidor local | Node HTTP con operaciones asíncronas | Aplicado: se conserva el servidor existente y se añaden validación de configuración, respuestas consistentes y guardados temporales con reemplazo. Un framework aporta más valor si aparecen muchas rutas, autenticación o clientes remotos. |
| Interfaz | JavaScript actual frente a Vue | Se mantiene la interfaz. Se corrigen consultas simultáneas y esperas indefinidas. Vue puede facilitar componentes compartidos cuando crezcan las pantallas y formularios, pero hoy implicaría una reescritura sin una mejora funcional suficiente. |
| Almacenamiento | JSON frente a SQLite | Se conserva JSON para configuración y último estado. SQLite sería mi siguiente elección para historial de niveles, alertas persistentes, informes o auditoría. No hay esos requisitos todavía. |
| SNMP | sockets actuales frente a PySNMP 7.1 | Se conserva el adaptador actual y se limita la concurrencia. PySNMP sería una mejora para SNMPv3, IPv6, consultas WALK y equipos con respuestas distintas. El adaptador actual es limitado y no sustituye una implementación completa de SNMP. La configuración técnica existente pide no incorporar dependencias SNMP y faltan pruebas contra las impresoras reales. |
| Supervisión | launcher local frente a PM2 | Se corrige el launcher: fallos al iniciar un ejecutable vuelven a intentarse, el cierre cancela reinicios y las rutas parten del directorio del proyecto. PM2 aporta gestión y registros para servidores permanentes; requiere planificar el arranque en Windows y conservar el cierre voluntario de este bot. |
| Instalación | npm ci frente a npm install | Aplicado: instala las versiones del archivo de bloqueo y evita resolver versiones diferentes en cada equipo. El entorno Python ya no requiere descargas de paquetes. |

## Cambios de comportamiento

- El monitor recarga comunidad, umbral, URL local y bandejas en cada ciclo.
- Las alertas solo se marcan enviadas si el bot confirma el envío a todos los destinatarios configurados de turno. El indicador significa que Baileys aceptó el envío; no confirma lectura ni recepción en el teléfono.
- Fallos o entregas parciales se reintentan en el siguiente ciclo. Una entrega parcial puede generar mensajes repetidos; no se implementó una cola durable ni deduplicación entre reinicios.
- El monitor limita consultas SNMP a 32 trabajadores. Esto limita recursos, pero puede aumentar el tiempo de consulta de flotas grandes.
- El estado se escribe en un archivo temporal antes del reemplazo. Una consulta `!papel` no pisa el estado compartido del monitor.
- El servidor valida operarios, impresoras y configuración TV antes de guardar, y serializa guardados a un mismo archivo.
- Las vistas no acumulan solicitudes cuando una consulta tarda y muestran error después del tiempo de espera.

## Validación y límites

Pruebas locales: 17 pruebas Node, cinco pruebas Python, comprobación de sintaxis de los módulos modificados y comprobación de formato del cambio. Las pruebas usan servidores locales efímeros y SNMP simulado; no consultan las impresoras de la universidad ni envían mensajes a operarios.

La integración anterior ya obtuvo un QR real de WhatsApp. Sigue pendiente validar el sistema completo en el equipo real con su número, impresoras, Python del entorno virtual y Node portable. El instalador completo no se ejecutó para no modificar la instalación del usuario.

## Fuentes oficiales

- [Python: urllib.request](https://docs.python.org/3/library/urllib.request.html)
- [Python: reloj monotónico](https://docs.python.org/3/library/time.html#time.monotonic)
- [Python: ThreadPoolExecutor](https://docs.python.org/3/library/concurrent.futures.html)
- [Node: operaciones de archivos](https://nodejs.org/api/fs.html)
- [MDN: consultas periódicas sin solapamiento](https://developer.mozilla.org/en-US/docs/Web/API/Window/setInterval)
- [Vue: introducción](https://vuejs.org/guide/introduction.html)
- [SQLite: usos apropiados](https://www.sqlite.org/whentouse.html)
- [PySNMP 7.1: capacidades y versiones](https://docs.lextudio.com/pysnmp/v7.1/)
- [PM2: gestión de procesos](https://pm2.keymetrics.io/docs/usage/process-management/)
- [PM2: arranque del sistema](https://pm2.keymetrics.io/docs/usage/startup/)
