/** Only explicit requests for this app. Never accept an APK address or start the installer by voice. */
export function updateIntent(text) {
  const words = (text.toLowerCase().match(/[а-яіїєґa-z0-9]+/g) || []).join(' ')
    .replace(/^(?:жу+[жчш]+[иі]ку?|шушику?|жужика?|zhuzhyk) /, '')
    .replace(/^будь ласка /, '').replace(/ будь ласка$/, '');
  if (['яка в тебе версія', 'яка у тебе версія', 'яка твоя версія', 'скажи свою версію'].includes(words)) return 'version';
  if (['оновись', 'оновися', 'онови себе', 'онови жужика', 'онови застосунок',
    'перевір оновлення', 'перевір наявність оновлень', 'чи є оновлення', 'є оновлення',
    'встанови оновлення', 'завантаж оновлення'].includes(words)) return 'check';
  return null;
}

export function updateMessage({ code, version }) {
  const messages = {
    checking: 'Перевіряю оновлення.',
    busy: 'Перевірка вже триває.',
    downloading: 'Завантажую версію ' + version + '. Потім перевірю підпис.',
    current: 'На телевізорі в мене версія ' + version + '. Новішої немає.',
    configuration: 'Спершу налаштуй підключення до ПК.',
    disabled: 'На ПК вимкнена перевірка оновлень.',
    network: 'Не вдалося зв’язатися з сервером. Перевір підключення до ПК.',
    unauthorized: 'ПК відхилив запит. Перевір токен у налаштуваннях.',
    rate_limited: 'GitHub тимчасово обмежив перевірки. Спробуй пізніше.',
    unavailable: 'Не вдалося перевірити нову версію на GitHub. Спробуй пізніше.',
    download: 'Не вдалося завантажити оновлення. Перевір інтернет на телевізорі.',
    invalid: 'Не вдалося перевірити пакет оновлення. Встановлення скасовано.',
    installer: 'Не вдалося відкрити інсталятор. Перевір оновлення ще раз.',
  };
  return messages[code] || messages.unavailable;
}

// In room mode the microphone is nearly always waiting for the wake word.
export function updateMaySpeak({ state, listenMode, paused, busy }) {
  return state === 'idle' && !paused && !busy && (!listenMode || listenMode === 'wake');
}

// Only a previously verified, still-pending native download can survive a transient failure.
export function recoverUpdate(code, pending) {
  return ['network', 'rate_limited', 'unavailable', 'download'].includes(code) ? pending() : null;
}
