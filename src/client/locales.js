/**
 * Web dictionaries for the advisor seat. Only runtime UI copy lives here;
 * `locale/*.json` is the plugin-manager display metadata.
 */

/** Locale namespace owned by this plugin's Web UI. */
export const NS = 'advisor-seat'

/** Simplified Chinese copy. */
export const zh = {
  'row.unset': '顾问：未设置',
  'row.enabled': '顾问：{selection}',
  'row.tooltip': '选择审阅本会话的外部顾问模型（不会自动开启；若其模型支持图像，会话中的图片会随转写发送给它）',
  'search.placeholder': '搜索顾问模型',
  'search.noResults': '没有匹配的顾问模型',
  'picker.empty': '当前没有可用的模型目录',
  'picker.off': '无顾问（关闭）',
  'picker.groupSession': '本会话',
  'picker.effortSuffix': '{model} · {effort}',
  'picker.failed': '无法应用顾问选择：{message}',
  'picker.aria': '顾问选择器',
  'picker.listAria': '顾问模型列表',
  'picker.loading': '正在加载模型目录…',
  'picker.retry': '重试',
  'command.description': '开启、关闭或查看按需顾问',
}

/** English copy. */
export const en = {
  'row.unset': 'Advisor: not set',
  'row.enabled': 'Advisor: {selection}',
  'row.tooltip': 'Choose the outside advisor model for this session; when that model accepts images, conversation images are sent with the transcript',
  'search.placeholder': 'Search advisor models',
  'search.noResults': 'No matching advisor model',
  'picker.empty': 'No model catalog is available',
  'picker.off': 'No advisor (off)',
  'picker.groupSession': 'This session',
  'picker.effortSuffix': '{model} · {effort}',
  'picker.failed': 'Could not apply the advisor selection: {message}',
  'picker.aria': 'Advisor picker',
  'picker.listAria': 'Advisor models',
  'picker.loading': 'Loading the model catalog…',
  'picker.retry': 'Retry',
  'command.description': 'Turn the on-demand advisor on, off, or report it',
}
