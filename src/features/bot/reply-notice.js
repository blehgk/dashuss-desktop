// Aviso al resto del turno: quién respondió, a quién y qué.
export function avisoRespuesta({ respondedor, destinatario, id, mensaje }) {
    return `📤 Respuesta enviada
--------------------------------------------
👤 ${respondedor} respondió a ${destinatario} (${id})
--------------------------------------------
💬 ${mensaje}
--------------------------------------------`;
}
