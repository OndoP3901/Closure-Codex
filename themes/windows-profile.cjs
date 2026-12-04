function parseProfile(command) {
  const match = /(?:^|\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s]+))(?=\s|$)/i.exec(command || '')
  return match ? match[1] || match[2] || match[3] : null
}

module.exports = { parseProfile }
