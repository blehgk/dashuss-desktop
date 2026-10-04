# Correcciones 1.0.2

Se conserva la operación manual por turnos: WhatsApp termina a las 22:00 y quien llega inicia la aplicación o el servicio. El monitor puede continuar. El plazo queda asociado a la fecha de inicio; una suspensión que atraviesa medianoche no prolonga el turno anterior. Al reanudar se comprueba ese plazo. El aviso de despedida y el cierre tienen tiempos máximos.

Los formularios validan teléfonos, direcciones y duplicados antes de guardar. Solo actualizan la pantalla después de que el servidor confirma el cambio; un rechazo mantiene el formulario abierto para corregir o reintentar. El umbral de papel se configura desde el panel y se utiliza en sus indicadores.

El monitor valida la estructura BER, comunidad, identificador de petición, OID y errores de cada respuesta SNMP. Las respuestas parciales conservan los datos disponibles y se distinguen de una desconexión. Un suministro con cantidad desconocida nunca se presenta como 100%. Las entregas pendientes se procesan en otro hilo, por lo que una espera de WhatsApp no bloquea las lecturas solicitadas.

El panel sigue limitado a 127.0.0.1. Rechaza hosts y orígenes ajenos; las escrituras requieren JSON y un token de sesión. Una política de contenido restringe los recursos y se eliminaron los manejadores de eventos en HTML.

La configuración y los registros persistentes se escriben mediante sustitución de archivos completos. Se conserva la última copia válida en archivos .bak y se recupera ante JSON corrupto, informándolo en la actividad. Estas copias locales no reemplazan un respaldo externo del equipo. Los registros de entrega completados se depuran después de 90 días; las entregas pendientes se conservan. Las sesiones de WhatsApp mantienen su tratamiento independiente y requieren respaldo del directorio de datos.

Validación: 33 pruebas Node y 10 Python, pruebas de escritorio para altas, modificaciones, bajas, configuración TV, recuperación tras entrada inválida y lectura parcial, además de una entrega HTTP lenta con simulador SNMP local. No se enviaron mensajes a teléfonos reales. Las seis impresoras configuradas no respondieron desde el equipo de desarrollo; queda pendiente probarlas en su red y vincular un teléfono para una prueba de turno completa. Las confirmaciones de envío siguen indicando aceptación por WhatsApp, no lectura del destinatario, y puede repetirse un envío si el equipo se interrumpe antes de persistir su confirmación.
