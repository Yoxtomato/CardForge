// These identifiers are part of existing on-disk study indexes, not locales.
const examples = { zh: require('./zh.json'), en: require('./en.json') }
const guides = Object.fromEntries(Object.entries(examples).map(([id, data]) => [id, data.name]))
module.exports = { examples, guides }
