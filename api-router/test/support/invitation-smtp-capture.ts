import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'

export type SmtpMessage = {
  recipients: string[]
  source: string
  accepted: boolean
}

// Captura las transacciones en memoria y responde al DATA sin reenviar correo.
export async function startInvitationSmtpCapture() {
  const messages: SmtpMessage[] = []
  const sockets = new Set<Socket>()
  let rejectNext = false

  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => sockets.delete(socket))
    socket.setEncoding('utf8')
    socket.write('220 atempo.test SMTP local\r\n')
    const recipients: string[] = []
    let source: string[] | undefined
    let buffer = ''

    function readLine(line: string) {
      if (source) {
        if (line !== '.') {
          source.push(line.startsWith('..') ? line.slice(1) : line)
          return
        }
        const accepted = !rejectNext
        rejectNext = false
        messages.push({
          recipients: [...recipients],
          source: source.join('\r\n'),
          accepted,
        })
        source = undefined
        socket.write(
          accepted ? '250 Aceptado\r\n' : '554 Rechazo de captura local\r\n',
        )
        return
      }

      const recipient = /^RCPT TO:\s*<([^>]+)>$/i.exec(line)
      if (recipient) {
        recipients.push(recipient[1])
        socket.write('250 Destinatario admitido\r\n')
      } else if (line === 'DATA') {
        source = []
        socket.write('354 Fin con un punto\r\n')
      } else if (/^(EHLO |HELO |MAIL FROM:)/i.test(line)) {
        socket.write('250 atempo.test\r\n')
      } else if (line === 'QUIT') {
        socket.end('221 Fin\r\n')
      } else {
        socket.write('500 Comando no previsto\r\n')
      }
    }

    socket.on('data', (chunk: string) => {
      buffer += chunk
      let end = buffer.indexOf('\r\n')
      while (end !== -1) {
        readLine(buffer.slice(0, end))
        buffer = buffer.slice(end + 2)
        end = buffer.indexOf('\r\n')
      }
    })
  })

  const listening = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await listening
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('La captura SMTP no tiene un puerto local.')
  }
  return {
    messages,
    port: address.port,
    rejectNextMessage() {
      rejectNext = true
    },
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    },
  }
}
