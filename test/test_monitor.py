import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location('monitor', Path(__file__).parents[1] / 'src/features/monitor/monitor.py')
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        for name, value in [('episodes_path', str(Path(self.directory.name) / 'episodes.json')),
                            ('alert_episodes', {}), ('bot_available', lambda: True)]:
            patcher = patch.object(monitor, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_episodes_survive_restart_and_recovery_starts_new_episode(self):
        data = {'1': {'nombre': 'Impresora', 'promedio': 5, 'detalle': [], 'toner': 80}}
        with patch.object(monitor, 'obtener_estado_impresoras', return_value=data), patch.object(monitor, 'impresoras_alertadas', set()), patch.object(monitor, 'enviar_alerta', return_value=True) as send:
            monitor.revisar_impresoras()
            first_id = send.call_args.args[1]
            monitor.load_episodes()
            monitor.revisar_impresoras()
            self.assertEqual(send.call_count, 1)
            data['1']['promedio'] = 80
            monitor.revisar_impresoras()
            data['1']['promedio'] = 5
            monitor.revisar_impresoras()
            self.assertNotEqual(send.call_args.args[1], first_id)

    def test_closed_shift_keeps_pending_without_http_attempts(self):
        data = {'1': {'nombre': 'Impresora', 'promedio': 5, 'detalle': [], 'toner': 80}}
        with patch.object(monitor, 'obtener_estado_impresoras', return_value=data), patch.object(monitor, 'impresoras_alertadas', set()), patch.object(monitor, 'bot_available', return_value=False), patch.object(monitor, 'enviar_alerta') as send:
            monitor.revisar_impresoras()
            send.assert_not_called()
            self.assertFalse(monitor.alert_episodes['1']['delivered'])

    def test_atomic_state(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parents[2]) as directory:
            target = Path(directory) / 'state.json'
            target.write_text('{"old":true}', encoding='utf-8')
            with patch.object(monitor, 'storage_path', str(target)):
                monitor.guardar_estado({'1': {'nombre': 'Impresora'}})
            self.assertEqual(json.loads(target.read_text(encoding='utf-8'))['impresoras']['1']['nombre'], 'Impresora')
            self.assertEqual(list(Path(directory).glob('*.tmp')), [])

    def test_failed_replace_keeps_old_state(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parents[2]) as directory:
            target = Path(directory) / 'state.json'
            target.write_text('{"old":true}', encoding='utf-8')
            with patch.object(monitor, 'storage_path', str(target)), patch.object(monitor.os, 'replace', side_effect=OSError('occupied')):
                monitor.guardar_estado({})
            self.assertEqual(json.loads(target.read_text(encoding='utf-8')), {'old': True})
            self.assertEqual(list(Path(directory).glob('*.tmp')), [])

    def test_failed_delivery_is_retried(self):
        data = {'1': {'nombre': 'Impresora', 'promedio': 5, 'detalle': [], 'toner': 80}}
        with patch.object(monitor, 'obtener_estado_impresoras', return_value=data), patch.object(monitor, 'impresoras_alertadas', set()), patch.object(monitor, 'enviar_alerta', side_effect=[False, True]) as send:
            monitor.revisar_impresoras()
            self.assertNotIn('1', monitor.impresoras_alertadas)
            monitor.revisar_impresoras()
            self.assertIn('1', monitor.impresoras_alertadas)
            monitor.revisar_impresoras()
            self.assertEqual(send.call_count, 2)

    def test_reload_updates_threshold_and_trays_without_writing_query(self):
        config = {'community': 'new', 'alerts_threshold_paper': 40,
                  'trays': {'9': 'Nueva'}, 'devices': {'127.0.0.1': {'nombre': 'Test', 'monitorear_toner': False}}}
        with tempfile.TemporaryDirectory(dir=Path(__file__).parents[2]) as directory:
            file = Path(directory) / 'printers.json'
            file.write_text(json.dumps(config), encoding='utf-8')
            with patch.object(monitor, 'config_path', str(file)), patch.object(monitor, 'snmp_get_int', side_effect=lambda ip, oid: 100 if oid.startswith(monitor.OID_CAP) else 10), patch.object(monitor, 'guardar_estado') as save:
                result = monitor.obtener_estado_impresoras(guardar=False)
                self.assertEqual(monitor.UMBRAL_ALERTA, 40)
                self.assertEqual(monitor.COMMUNITY, 'new')
                self.assertEqual(result['127.0.0.1']['detalle'], [{'bandeja': 'Nueva', 'pct': 10, 'status': 'value'}])
                save.assert_not_called()

    def test_snmp_transaction_validation_and_special_values(self):
        oid = monitor.oid_encode(monitor.OID_TONER_LEVEL)
        def packet(value=80, rid=123, error=0, returned_oid=oid):
            binding = monitor.ber(0x30, monitor.ber(6, returned_oid) + monitor.ber(2, value.to_bytes(2, 'big', signed=True)))
            pdu = monitor.ber(0xa2, monitor.ber(2, rid.to_bytes(4, 'big')) + monitor.ber(2, bytes([error])) + monitor.ber(2, b'\0') + monitor.ber(0x30, binding))
            return monitor.ber(0x30, monitor.ber(2, b'\0') + monitor.ber(4, b'public') + pdu)
        self.assertEqual(monitor.parse_snmp_response(packet(), 123, oid, b'public').value, 80)
        self.assertEqual(monitor.parse_snmp_response(packet(-3), 123, oid, b'public').status, 'some')
        self.assertEqual(monitor.parse_snmp_response(packet(error=5), 123, oid, b'public').status, 'error')
        self.assertIsNone(monitor.parse_snmp_response(packet(error=5), 123, oid, b'public').value)
        for damaged in [packet(rid=124), packet(returned_oid=b'bad'), packet()[:-1]]:
            with self.assertRaises(ValueError): monitor.parse_snmp_response(damaged, 123, oid, b'public')

    def test_unknown_levels_keep_connection_and_details(self):
        config = {'community': 'public', 'trays': {'2': 'Bandeja'}, 'devices': {'127.0.0.1': {'nombre': 'Test'}}}
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'printers.json'
            file.write_text(json.dumps(config), encoding='utf-8')
            with patch.object(monitor, 'config_path', str(file)), patch.object(monitor, 'snmp_get_int', side_effect=lambda ip, oid: monitor.SNMPResult(100 if oid.startswith(monitor.OID_CAP) or oid == monitor.OID_TONER_CAP else -3, 'value' if oid.startswith(monitor.OID_CAP) or oid == monitor.OID_TONER_CAP else 'some')):
                result = monitor.obtener_estado_impresoras(guardar=False)['127.0.0.1']
                self.assertTrue(result['connected'])
                self.assertEqual(result['paper_status'], 'some')
                self.assertEqual(result['toner'], 'SOME')
                self.assertEqual(result['detalle'][0]['status'], 'some')

    def test_reading_cycle_can_skip_network_delivery_and_confirmation_is_applied_by_id(self):
        data = {'1': {'nombre': 'Impresora', 'promedio': 5, 'detalle': [], 'toner': 80}}
        with patch.object(monitor, 'obtener_estado_impresoras', return_value=data), patch.object(monitor, 'impresoras_alertadas', set()), patch.object(monitor, 'enviar_alerta') as send:
            monitor.revisar_impresoras(enviar=False)
            send.assert_not_called()
            episode = monitor.alert_episodes['1']
            monitor.apply_deliveries([('1', 'old-episode')])
            self.assertFalse(episode['delivered'])
            monitor.apply_deliveries([('1', episode['id'])])
            self.assertTrue(episode['delivered'])

    def test_http_confirmation_required(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.read.return_value = b'{"ok":false}'
        opener = MagicMock()
        opener.open.return_value = response
        with patch.object(monitor, 'build_opener', return_value=opener):
            self.assertFalse(monitor.enviar_alerta('Test'))
            response.read.return_value = b'{"ok":true}'
            self.assertTrue(monitor.enviar_alerta('Test'))


if __name__ == '__main__':
    unittest.main()
