import { createApp } from './create-app'

const port = Number(process.env.PORT) || 3003
const host = process.env.HOST || '127.0.0.1'

const app = createApp(undefined, {
  serviceToken: process.env.ATEMPO_RUSTFS_SERVICE_TOKEN,
})

app.listen(port, host, () => {
  console.log(`api-rustfs listening on port ${port}`)
})
