import socket
import time
import tempfile
from urllib.request import Request, build_opener, ProxyHandler
import sys
import json
import os
import uuid
import secrets
from dataclasses import dataclass
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor, as_completed

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, 'reconfigure'):
        stream.reconfigure(encoding='utf-8')

def atomic_json(file, data, backup=True):
    os.makedirs(os.path.dirname(file), exist_ok=True)
    if backup and os.path.exists(file):
        try:
            with open(file, encoding='utf-8') as old:
                previous = json.load(old)
            atomic_json(file + '.bak', previous, backup=False)
        except (ValueError, OSError):
            # No reemplazar una copia válida con un original dañado.
            pass
    temp = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=os.path.dirname(file), suffix='.tmp', delete=False) as stream:
            temp = stream.name
            json.dump(data, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, file)
    finally:
        if temp and os.path.exists(temp):
            os.unlink(temp)


def read_json(file):
    try:
        with open(file, encoding='utf-8') as stream:
            return json.load(stream)
    except (ValueError, OSError) as original:
        try:
            with open(file + '.bak', encoding='utf-8') as stream:
                data = json.load(stream)
            atomic_json(file, data, backup=False)
            print('Se recuperó una copia válida de ' + file, file=sys.stderr)
            return data
        except (ValueError, OSError):
            raise original

# Cargar configuraciones centralizadas
base_dir = os.path.dirname(os.path.abspath(__file__))
core_dir = (os.path.join(os.environ["DASHUSS_DATA_DIR"], "core")
            if os.environ.get("DASHUSS_DATA_DIR") else
            os.path.abspath(os.path.join(base_dir, "..", "..", "core")))
config_path = os.path.join(core_dir, "config", "printers.json")
storage_path = os.path.join(core_dir, "storage", "printers_state.json")

try:
    config = read_json(config_path)
except Exception as e:
    print(f"❌ Error al cargar configuración printers.json: {e}")
    sys.exit(1)

COMMUNITY = config.get("community", "public")
UMBRAL_ALERTA = config.get("alerts_threshold_paper", 20)
BOT_API_URL = config.get("bot_api_url", "http://127.0.0.1:3001/alerta")

# Convertir claves de bandejas a enteros
TRAY_NAMES = {int(k): v for k, v in config.get("trays", {}).items()}

# Mapear dispositivos y alias
PRINTERS = {ip: dev["nombre"] for ip, dev in config.get("devices", {}).items()}
PRINTER_ALIASES = {ip: dev.get("aliases", []) for ip, dev in config.get("devices", {}).items()}

OID_CAP       = "1.3.6.1.2.1.43.8.2.1.9.1."
OID_LEVEL     = "1.3.6.1.2.1.43.8.2.1.10.1."
OID_TONER_CAP   = "1.3.6.1.2.1.43.11.1.1.8.1.1"
OID_TONER_LEVEL = "1.3.6.1.2.1.43.11.1.1.9.1.1"

impresoras_alertadas = set()
alert_episodes = {}
episodes_path = os.path.join(core_dir, 'storage', 'alert_episodes.json')
refresh_path = os.path.join(core_dir, 'storage', 'monitor_refresh.json')
refresh_id = None




def load_episodes():
    global alert_episodes, impresoras_alertadas
    try:
        alert_episodes = read_json(episodes_path)
    except FileNotFoundError:
        alert_episodes = {}
    impresoras_alertadas = {ip for ip, episode in alert_episodes.items() if episode.get('delivered')}


def bot_available():
    if datetime.now().hour >= 22:
        return False
    try:
        with open(os.path.join(core_dir, 'storage', 'bot_status.json'), encoding='utf-8') as stream:
            return json.load(stream).get('status') == 'connected'
    except (OSError, ValueError):
        return False


def requested_refresh():
    try:
        with open(refresh_path, encoding='utf-8') as stream:
            return json.load(stream).get('id')
    except FileNotFoundError:
        return None



@dataclass(frozen=True)
class SNMPResult:
    value: object
    status: str


def ber(tag, data):
    size = len(data)
    length = bytes([size]) if size < 128 else bytes([0x80 | ((size.bit_length() + 7) // 8)]) + size.to_bytes((size.bit_length() + 7) // 8, 'big')
    return bytes([tag]) + length + data


def ber_read(data, pos=0):
    if pos + 2 > len(data):
        raise ValueError('BER incompleto')
    tag, size = data[pos], data[pos + 1]
    pos += 2
    if size & 0x80:
        count = size & 0x7f
        if not 1 <= count <= 4 or pos + count > len(data):
            raise ValueError('Longitud BER inválida')
        size = int.from_bytes(data[pos:pos + count], 'big')
        pos += count
    end = pos + size
    if end > len(data):
        raise ValueError('BER truncado')
    return tag, data[pos:end], end


def oid_encode(oid):
    parts = [int(part) for part in oid.split('.')]
    if len(parts) < 2 or parts[0] not in (0, 1, 2) or parts[1] < 0 or (parts[0] < 2 and parts[1] > 39):
        raise ValueError('OID inválido')
    encoded = bytearray()
    for part in [40 * parts[0] + parts[1], *parts[2:]]:
        if not 0 <= part <= 0xffffffff:
            raise ValueError('OID fuera de rango')
        group = [part & 127]
        while part > 127:
            part >>= 7
            group.append(part & 127)
        encoded.extend(byte | (128 if index else 0) for index, byte in reversed(list(enumerate(group))))
    return bytes(encoded)


def parse_snmp_response(data, request_id, oid, community):
    tag, outer, end = ber_read(data)
    if tag != 0x30 or end != len(data): raise ValueError('Paquete inválido')
    tag, version, pos = ber_read(outer)
    if tag != 2 or version != b'\x00': raise ValueError('Versión inválida')
    tag, received_community, pos = ber_read(outer, pos)
    if tag != 4 or received_community != community: raise ValueError('Comunidad inválida')
    tag, pdu, end = ber_read(outer, pos)
    if tag != 0xa2 or end != len(outer): raise ValueError('PDU inválida')
    tag, rid, pos = ber_read(pdu)
    if tag != 2 or int.from_bytes(rid, 'big', signed=True) != request_id: raise ValueError('Respuesta de otra consulta')
    tag, error, pos = ber_read(pdu, pos)
    if tag != 2: raise ValueError('Estado inválido')
    error_status = int.from_bytes(error, 'big')
    tag, index, pos = ber_read(pdu, pos)
    if tag != 2: raise ValueError('Índice inválido')
    tag, bindings, end = ber_read(pdu, pos)
    if tag != 0x30 or end != len(pdu): raise ValueError('Variables inválidas')
    tag, binding, end = ber_read(bindings)
    if tag != 0x30 or end != len(bindings): raise ValueError('Variable inválida')
    tag, returned_oid, pos = ber_read(binding)
    if tag != 6 or returned_oid != oid: raise ValueError('OID inesperado')
    tag, value, end = ber_read(binding, pos)
    if end != len(binding): raise ValueError('Variable truncada')
    if error_status: return SNMPResult(None, 'unsupported' if error_status == 2 else 'error')
    if tag not in (0x02, 0x41, 0x42) or not 1 <= len(value) <= 8: return SNMPResult(None, 'unsupported')
    integer = int.from_bytes(value, 'big', signed=tag == 2)
    return SNMPResult(integer, 'some' if integer == -3 else 'unknown' if integer < 0 else 'value')


def snmp_get_int(ip, oid_str):
    oid = oid_encode(oid_str)
    community = COMMUNITY.encode('utf-8')
    request_id = secrets.randbelow(0x7ffffffe) + 1
    variables = ber(0x30, ber(0x30, ber(6, oid) + ber(5, b'')))
    pdu = ber(0xa0, ber(2, request_id.to_bytes(4, 'big')) + ber(2, b'\0') + ber(2, b'\0') + variables)
    packet = ber(0x30, ber(2, b'\0') + ber(4, community) + pdu)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        # UDP conectado filtra respuestas de otros equipos/puertos.
        sock.connect((ip, 161))
        sock.settimeout(0.5)
        try:
            sock.send(packet)
            data = sock.recv(4096)
            return parse_snmp_response(data, request_id, oid, community)
        except (OSError, ValueError):
            return None


def guardar_estado(datos):
    """Guarda la información de las impresoras ordenadas en la capa de storage de core"""
    try:
        dir_name = os.path.dirname(storage_path)
        if not os.path.exists(dir_name):
            os.makedirs(dir_name)
            
        data_final = {
            "updated_at": datetime.now().astimezone().isoformat(),
            "refresh_request": refresh_id,
            "alerts_threshold_paper": UMBRAL_ALERTA,
            "ultima_actualizacion": datetime.now().strftime('%d/%m/%Y %H:%M:%S'),
            "impresoras": datos
        }
        
        atomic_json(storage_path, data_final)

    except Exception as e:
        print(f"❌ Error al guardar el JSON del estado en storage: {e}")


def obtener_estado_impresoras(guardar=True):
    resultado = {}
    global config, PRINTERS, PRINTER_ALIASES, COMMUNITY, UMBRAL_ALERTA, BOT_API_URL, TRAY_NAMES
    try:
        config = read_json(config_path)
        COMMUNITY = config.get("community", "public")
        UMBRAL_ALERTA = config.get("alerts_threshold_paper", 20)
        BOT_API_URL = config.get("bot_api_url", "http://127.0.0.1:3001/alerta")
        TRAY_NAMES = {int(k): v for k, v in config.get("trays", {}).items()}
        PRINTERS = {ip: dev["nombre"] for ip, dev in config.get("devices", {}).items()}
        PRINTER_ALIASES = {ip: dev.get("aliases", []) for ip, dev in config.get("devices", {}).items()}
    except Exception as e:
        print(f"❌ Error al recargar config en monitor: {e}", file=sys.stderr)

    DEVICES = config.get("devices", {})

    queries = [] # list of tuples: (ip, qtype, key, oid)
    
    for ip, nombre in PRINTERS.items():
        dev_conf = DEVICES.get(ip, {})
        monitorear_papel = dev_conf.get("monitorear_papel", True)
        monitorear_toner = dev_conf.get("monitorear_toner", True)
        
        # Inicializar estructura de resultado
        resultado[ip] = {
            "nombre": nombre, 
            "promedio": None, 
            "detalle": [],
            "toner": None,
            "monitorear_papel": monitorear_papel,
            "monitorear_toner": monitorear_toner,
            "connected": None if not (monitorear_papel or monitorear_toner) else False,
            "paper_status": "disabled" if not monitorear_papel else "no_response",
            "toner_status": "disabled" if not monitorear_toner else "no_response"
        }
        
        if monitorear_papel:
            for tray_idx in TRAY_NAMES.keys():
                queries.append((ip, 'paper_cap', tray_idx, OID_CAP + str(tray_idx)))
                queries.append((ip, 'paper_level', tray_idx, OID_LEVEL + str(tray_idx)))
                
        if monitorear_toner:
            queries.append((ip, 'toner_cap', None, OID_TONER_CAP))
            queries.append((ip, 'toner_level', None, OID_TONER_LEVEL))

    # Ejecutar peticiones SNMP en paralelo
    temp_data = {ip: {"bandejas_raw": {}, "toner_cap": None, "toner_level": None} for ip in PRINTERS}
    
    if queries:
        with ThreadPoolExecutor(max_workers=min(len(queries), 32)) as executor:
            future_to_query = {
                executor.submit(snmp_get_int, ip, oid): (ip, qtype, key)
                for ip, qtype, key, oid in queries
            }
            
            for future in as_completed(future_to_query):
                ip, qtype, key = future_to_query[future]
                try:
                    val = future.result()
                except Exception:
                    val = None
                    
                if val is not None:
                    resultado[ip]['connected'] = True
                    status = val.status if isinstance(val, SNMPResult) else ('some' if val == -3 else 'unknown' if val < 0 else 'value')
                    val = val.value if isinstance(val, SNMPResult) else val
                    temp_data[ip].setdefault('statuses', {})[(qtype, key)] = status
                    if val is None:
                        continue
                    if qtype == 'paper_cap':
                        if key not in temp_data[ip]["bandejas_raw"]: 
                            temp_data[ip]["bandejas_raw"][key] = {}
                        temp_data[ip]["bandejas_raw"][key]["cap"] = val
                    elif qtype == 'paper_level':
                        if key not in temp_data[ip]["bandejas_raw"]: 
                            temp_data[ip]["bandejas_raw"][key] = {}
                        temp_data[ip]["bandejas_raw"][key]["level"] = val
                    elif qtype == 'toner_cap':
                        temp_data[ip]["toner_cap"] = val
                    elif qtype == 'toner_level':
                        temp_data[ip]["toner_level"] = val

    # Procesar resultados finales
    for ip, info in resultado.items():
        t_data = temp_data.get(ip, {})
        
        # 1. Procesar bandejas
        if info["monitorear_papel"]:
            bandejas_pct = []
            detalle = []
            for tray_idx, tray_name in TRAY_NAMES.items():
                raw = t_data["bandejas_raw"].get(tray_idx, {})
                cap = raw.get("cap")
                level = raw.get("level")
                if cap and cap > 0 and level is not None and level >= 0:
                    pct = min(100, round(level / cap * 100))
                    bandejas_pct.append(pct)
                    detalle.append({"bandeja": tray_name, "pct": pct, "status": "value"})
                else:
                    status = t_data.get('statuses', {}).get(('paper_level', tray_idx), 'unknown' if info['connected'] else 'no_response')
                    detalle.append({"bandeja": tray_name, "pct": None, "status": status if status != 'value' else 'unknown'})
            
            statuses = [t_data.get('statuses', {}).get(('paper_level', tray), 'no_response') for tray in TRAY_NAMES]
            info['paper_status'] = 'value' if bandejas_pct and len(bandejas_pct) == len(TRAY_NAMES) else 'partial' if bandejas_pct else 'some' if 'some' in statuses else 'unknown' if 'unknown' in statuses else 'unsupported' if 'unsupported' in statuses else 'error' if 'error' in statuses else 'unknown' if info['connected'] else 'no_response'
            info["detalle"] = detalle
            info["promedio"] = round(sum(bandejas_pct) / len(bandejas_pct)) if bandejas_pct else None
            
        # 2. Procesar tóner
        if info["monitorear_toner"]:
            t_cap = t_data.get("toner_cap")
            t_level = t_data.get("toner_level")
            
            if t_cap and t_cap > 0 and t_level is not None and t_level >= 0:
                info["toner"] = min(100, round(t_level / t_cap * 100))
                info["toner_status"] = "value"
            elif t_level == -3:
                info["toner"] = "SOME"
                info["toner_status"] = "some"
            else:
                info["toner"] = None
                info["toner_status"] = t_data.get("statuses", {}).get(("toner_level", None), "unknown" if info["connected"] else "no_response")

    if guardar:
        guardar_estado(resultado)
    return resultado



def resolver_alias(query):
    query = query.strip().lower()
    return [ip for ip, aliases in PRINTER_ALIASES.items() if query in aliases]


def enviar_alerta(mensaje, alert_id=None):
    """Solo confirma una alerta si el bot acepta la entrega a sus destinatarios."""
    try:
        request = Request(BOT_API_URL, data=json.dumps({"mensaje": mensaje, **({"id": alert_id} if alert_id else {})}).encode("utf-8"),
                          headers={"Content-Type": "application/json", "X-DashUSS-Token": os.environ.get("DASHUSS_ALERT_TOKEN", "")}, method="POST")
        # La API es local: no pasar por el proxy corporativo del equipo.
        with build_opener(ProxyHandler({})).open(request, timeout=120) as response:
            accepted = response.status == 200 and json.load(response).get("ok") is True
        ts = datetime.now().strftime('%H:%M')
        print(f"[{ts}] {'✅ Alerta enviada al bot' if accepted else '❌ Alerta no confirmada'}")
        return accepted
    except Exception as e:
        print(f"[{datetime.now().strftime('%H:%M')}] ❌ No se pudo enviar alerta al bot: {e}")
        return False


def revisar_impresoras(enviar=True):
    hora   = datetime.now().strftime('%d/%m/%Y %H:%M')
    estado = obtener_estado_impresoras()
    print(f"\n[{hora}] Revisando impresoras...")

    for removed in set(alert_episodes) - set(estado):
        del alert_episodes[removed]
        impresoras_alertadas.discard(removed)
    atomic_json(episodes_path, alert_episodes)
    for ip, data in estado.items():
        nombre   = data["nombre"]
        promedio = data["promedio"]
        detalle  = data["detalle"]
        toner    = data.get("toner")
        monitorear_papel = data.get("monitorear_papel", True)
        monitorear_toner = data.get("monitorear_toner", True)

        if not monitorear_papel:
            alert_episodes.pop(ip, None)
            impresoras_alertadas.discard(ip)
            atomic_json(episodes_path, alert_episodes)
        if not monitorear_papel and not monitorear_toner:
            print(f"  {nombre}: monitoreo desactivado por completo")
            continue

        if monitorear_papel and promedio is None:
            print(f"  {nombre}: sin respuesta")
            continue

        papel_str = f"{promedio}%" if monitorear_papel else "Desactivado"
        toner_str = f"{toner}%" if (monitorear_toner and toner is not None) else ("Desactivado" if not monitorear_toner else "Sin Datos")
        print(f"  {nombre}: Papel {papel_str} | Tóner: {toner_str}")

        if monitorear_papel and promedio is not None and promedio < UMBRAL_ALERTA:
            if ip not in impresoras_alertadas:
                detalle_texto = "\n".join(
                    [f"  {d['bandeja']}: {str(d['pct']) + '%' if isinstance(d['pct'], int) else 'Nivel desconocido'}" for d in detalle]
                ) or "  Sin datos"
                toner_val = f"{toner}%" if isinstance(toner, int) else (toner if toner is not None else "N/D")
                mensaje = (
                    f"🖨️ *ALERTA DE PAPEL* 🖨️\n"
                    f"--------------------------------------------\n"
                    f"📍 Impresora: {nombre}\n"
                    f"📊 Promedio Papel: {promedio}%\n"
                    f"🖤 Nivel de Tóner: {toner_val}\n"
                    f"--------------------------------------------\n"
                    f"📋 Detalle por bandeja:\n{detalle_texto}\n"
                    f"--------------------------------------------\n"
                    f"🕐 {hora}"
                )
                episode = alert_episodes.setdefault(ip, {"id": str(uuid.uuid4()), "message": mensaje, "createdAt": datetime.now().astimezone().isoformat(), "delivered": False})
                atomic_json(episodes_path, alert_episodes)
                if enviar and bot_available() and enviar_alerta(episode['message'], episode['id']):
                    episode['delivered'] = True
                    atomic_json(episodes_path, alert_episodes)
                    impresoras_alertadas.add(ip)
        else:
            if promedio is not None or not monitorear_papel:
                alert_episodes.pop(ip, None)
                atomic_json(episodes_path, alert_episodes)
            if ip in impresoras_alertadas:
                print(f"  ✅ {nombre} recuperado ({promedio}%), alertas reactivadas")
                impresoras_alertadas.discard(ip)


def deliver_pending():
    """El hilo de envíos no modifica el estado del monitor ni bloquea lecturas."""
    results = []
    with open(episodes_path, encoding='utf-8') as stream:
        pending = json.load(stream)
    for ip, episode in pending.items():
        if episode.get('delivered') or not bot_available():
            continue
        # Revalidar el episodio antes de cada envío; puede haberse recuperado el papel.
        with open(episodes_path, encoding='utf-8') as stream:
            current = json.load(stream).get(ip)
        if current and current['id'] == episode['id'] and not current.get('delivered'):
            if enviar_alerta(episode['message'], episode['id']):
                results.append((ip, episode['id']))
    return results


def apply_deliveries(results):
    for ip, episode_id in results:
        current = alert_episodes.get(ip)
        if current and current['id'] == episode_id:
            current['delivered'] = True
            impresoras_alertadas.add(ip)
    atomic_json(episodes_path, alert_episodes)


def main():
    global refresh_id
    # Las consultas del bot no escriben el estado compartido del monitor.
    if len(sys.argv) >= 2 and sys.argv[1] == "--consulta":
        estado = obtener_estado_impresoras(guardar=False)
        query = sys.argv[2].strip().lower() if len(sys.argv) >= 3 else None
        if query:
            ips = resolver_alias(query)
            result = ({ip: estado[ip] for ip in ips if ip in estado} if ips else
                      {"error": f'No se encontró ninguna impresora con el nombre "{query}"'})
        else:
            result = estado
        print(json.dumps(result))
        return

    load_episodes()
    print("Monitor activo. Revisando cada 10 min...")
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='alertas')
    delivery = None
    next_delivery = 0
    next_scan = 0
    try:
        while True:
            now = time.monotonic()
            if delivery is not None and delivery.done():
                try:
                    apply_deliveries(delivery.result())
                except Exception as error:
                    print(f'❌ Error al procesar entregas: {error}', file=sys.stderr)
                delivery = None
                next_delivery = now + 60
            requested = requested_refresh()
            if now >= next_scan or requested != refresh_id:
                refresh_id = requested
                revisar_impresoras(enviar=False)
                next_scan = time.monotonic() + 600
            if delivery is None and now >= next_delivery and bot_available() and any(not episode.get('delivered') for episode in alert_episodes.values()):
                delivery = executor.submit(deliver_pending)
            time.sleep(0.2)
    except KeyboardInterrupt:
        return
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    main()
