# DashUSS para Windows con Electron

La ventana principal utiliza el panel existente. El bot de Baileys corre en un proceso separado de Electron y el monitor utiliza Python. El ejecutable portable incluye ambos runtimes: el usuario final no necesita instalar Node ni Python.

## Uso

1. Abre `DashUSS-1.0.1-Windows.exe`.
2. Entra en **WhatsApp y servicios**. Cuando se requiere vinculación, la app abre esa pestaña automáticamente.
3. Escanea el QR desde WhatsApp → Dispositivos vinculados → Vincular un dispositivo.
4. Agrega los operarios y marca quién está de turno. En equipos nuevos la lista empieza vacía.
5. Revisa impresoras desde Monitoreo. **Abrir vista TV** abre otra ventana.

El QR se renueva automáticamente y se retira al conectar, detener el bot o vencer su tiempo. **Volver a vincular** solicita confirmación dentro de la app, cierra el bot y conserva una copia de la sesión anterior antes de generar otro QR.

La pestaña también permite iniciar y detener el bot y el monitor. Al cerrar la ventana principal, la app cierra ambos servicios y la ventana TV. El comando `a close` y el apagado de las 22:00 siguen deteniendo el bot; el panel permanece abierto.

## Datos y compatibilidad

En Windows, la configuración y la sesión se guardan en `%APPDATA%/DashUSS/`:

- `core/config/printers.json`
- `core/storage/users.json`
- `core/storage/tv_config.json`
- `core/storage/printers_state.json`
- `.baileys_auth/`

En desarrollo, la primera apertura copia la configuración del repositorio, incluidos operarios si existen localmente. En la distribución se excluyen operarios reales, estados y credenciales; se mantiene la configuración de impresoras del proyecto y los operarios comienzan vacíos. Las aperturas siguientes no sobrescriben datos.

La sesión del bot de consola es independiente: al pasar a la app se escanea un nuevo QR. La app permite una sola instancia. No ejecutes el bot CLI al mismo tiempo: ambos requieren el puerto local de alertas 3001. El panel Electron usa un puerto local disponible automáticamente y ambos servidores escuchan solo en 127.0.0.1.

La distribución es para Windows x64 con soporte de Electron 44. Desde 1.1.0 se entrega un instalador NSIS; también se conserva la alternativa portable. No contiene firma de código ni actualizador automático. Ver instalacion-windows.md para instalación, actualización y desinstalación.

## Desarrollo y distribución

```powershell
npm ci
npm start
# Mantener el modo de consola:
npm run start:cli
# Preparar Python embebido y generar el portable:
npm run dist:portable
```

`npm start` asegura la descarga de Electron si npm omitió su script de instalación. En desarrollo se busca Python embebido, un entorno `.venv` o Python del equipo. Si no está disponible, el panel y la vinculación siguen funcionando y se informa que el monitor no puede iniciarse. Se puede preparar el embebido con `npm run prepare:python`.

`prepare:python` descarga Python 3.14.8 x64 desde python.org, verifica el SHA-256 publicado en su manifiesto y lo extrae en `work/python`. El empaquetado lo incorpora en `resources/python`. El código y dependencias se distribuyen como archivos para que el monitor Python tenga una ruta real; no se usa ASAR.

Versiones incorporadas: Electron 44.5.1, electron-builder 26.15.3, Python 3.14.8 y Baileys 7.0.0-rc14. La vinculación y compatibilidad con WhatsApp siguen dependiendo de Baileys.

## Validación

```powershell
npm test
python -m unittest discover -s test -p test_monitor.py
```

Las pruebas del runtime verifican generación y retiro del QR, conversiones obsoletas, instancias duplicadas, cierre sin reinicios, copias de sesión y datos persistentes. La prueba de escritorio obtiene un QR real de WhatsApp, verifica el renderer aislado, muestra el QR, detiene el bot y abre TV con una configuración de pruebas sin impresoras ni operarios.

La prueba de escritorio solo está habilitada en desarrollo y se excluye del ejecutable. Requiere un directorio aislado con configuración sin impresoras. `DASHUSS_DESKTOP_DATA_DIR` dirige los datos a ese directorio y `DASHUSS_SMOKE_TEST=1` activa el recorrido automatizado, genera `smoke-result.json` y una captura local, y cierra la app. No activar ese modo sobre los datos reales del usuario.

Pendiente: vincular con el teléfono real y verificar mensajes y niveles SNMP en la red de impresoras. No se enviaron mensajes a operarios durante las pruebas.

## Referencias

Las correcciones posteriores de turnos, formularios, telemetría, protección del panel y recuperación de archivos se describen en [correcciones 1.0.2](correcciones-1.0.2.md).

- [Electron: aislamiento de contexto](https://www.electronjs.org/docs/latest/tutorial/context-isolation)
- [Electron: IPC](https://www.electronjs.org/docs/latest/tutorial/ipc)
- [Electron: utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process)
- [Python: distribución para Windows](https://www.python.org/downloads/windows/)
- [Python 3.14.8: manifiesto y hashes](https://www.python.org/ftp/python/3.14.8/windows-3.14.8.json)


## Operación por turnos y confiabilidad (1.0.1)

El operario abre la aplicación al llegar o inicia WhatsApp desde la pestaña de conexión si la ventana sigue abierta. A las 22:00 WhatsApp se detiene por fin de turno, sin reinicio automático. No se añadió bandeja, inicio con Windows ni reapertura programada. El monitor puede continuar leyendo, pero no intenta enviar mientras WhatsApp está detenido o después de las 22:00. Al reconectar se solicita una lectura nueva.

El botón de consulta pide una lectura SNMP al monitor, sin iniciar un segundo proceso. El panel principal y TV muestran la fecha real y advierten después de 12 minutos sin lecturas. El proceso activo indica ejecución; no garantiza respuesta de todas las impresoras.

Los episodios de papel bajo y las entregas por destinatario se guardan localmente. Una entrega parcial conserva las confirmaciones durante los reinicios; la recuperación del papel habilita un episodio nuevo. Las confirmaciones indican aceptación por WhatsApp, no lectura o entrega al teléfono. Si el equipo se interrumpe entre el envío externo y el guardado local, aún puede repetirse ese envío: no existe una transacción compartida con WhatsApp. No se envían episodios recuperados o de impresoras eliminadas.

Los comandos `r`, `a close` y `!papel` comprueban los operarios registrados en cada petición. Los destinatarios de alertas siguen siendo los marcados de turno. Los identificadores de remitentes se conservan al reiniciar; la actividad de la ventana muestra los últimos 150 registros de la sesión y el historial muestra las últimas 100 alertas. El historial completo permanece local y contiene contactos y mensajes; está excluido de Git y del ejecutable.

Se eliminaron pausas aleatorias y escritura simulada. El mecanismo de prueba de escritorio queda excluido de los paquetes de distribución. Las pruebas automatizadas no sustituyen la validación con teléfonos e impresoras reales.
