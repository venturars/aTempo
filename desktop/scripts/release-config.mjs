import { BlockList, isIP } from 'node:net'

const localAddresses = new BlockList()
localAddresses.addSubnet('127.0.0.0', 8, 'ipv4')
localAddresses.addAddress('0.0.0.0', 'ipv4')
localAddresses.addAddress('::1', 'ipv6')
localAddresses.addAddress('::', 'ipv6')
localAddresses.addSubnet('::ffff:127.0.0.0', 104, 'ipv6')
localAddresses.addAddress('::ffff:0.0.0.0', 'ipv6')

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- This standalone Node script uses JavaScript.
export function validateStudentSiteForRelease(routerUrl, studentSiteUrl) {
  // An unconfigured package cannot use the router; it may still be used as a demo.
  if (!routerUrl) return

  let url
  try {
    url = new URL(studentSiteUrl)
  } catch {
    throw new Error('Set VITE_STUDENT_SITE_URL to the HTTPS origin of the student web portal.')
  }

  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  const ipVersion = isIP(host)
  const loopback =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    (ipVersion !== 0 && localAddresses.check(host, ipVersion === 4 ? 'ipv4' : 'ipv6'))
  if (
    url.protocol !== 'https:' ||
    loopback ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('Set VITE_STUDENT_SITE_URL to the HTTPS origin of the student web portal.')
  }
}
