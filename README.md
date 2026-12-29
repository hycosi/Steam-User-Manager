English | [Русский](#русская-версия)

# SUM – Steam User Manager

A Manifest V3 extension for Chrome and Edge 120+: manage multiple Steam accounts in one browser, open isolated tab sessions, generate Steam Guard codes, and handle mobile confirmations. Works only on Steam domains and does not require Node.js to use.

The interface supports **English** and **Russian** (auto-detected from the browser language and switchable anytime via the **EN / RU** button in the header).

## Features

- **Account list** with avatar, Steam level, and animated profile background (respects reduced-motion preferences). Search by name or login (`/`).
- **Quick actions** on each row: set as main browser account, open in a new isolated tab, or re-login (left of the avatar); **Open**, **Refresh profile**, and **⋯** menu (right).
- **Isolated sessions.** **Open** creates a tab with its own cookies and `localStorage` for the selected account without affecting other accounts or the browser's normal session.
- **Steam Guard:** 5-character code with a countdown timer and click-to-copy. Requires `shared_secret` (can be imported from a `.maFile`).
- **Confirmations** for trades and market listings in a dedicated window (requires `identity_secret` and `device_id`).
- **Account bookmarks:** up to 18 links per account, with site data clearing for Steam URLs.
- **Backup:** export and import all accounts in a single JSON file with a preview before applying and optional password encryption.
- **Master password:** everything SUM saves is encrypted on your device. You enter it once after each browser start.
- **PIN and automatic lock:** unlock with a short PIN instead of the master password, and lock SUM after a chosen time.

## Installation

1. Download the repository (**Code → Download ZIP**) or clone it and extract it into a permanent folder.
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Enable **Developer mode** → **Load unpacked** → select the folder containing `manifest.json`.
4. Pin the extension to the browser toolbar.
5. Open SUM, read what it stores, and create a master password. **It cannot be recovered**, so also keep an exported backup.

**Updating:** replace the files in the same folder and click the reload button on the extension card. Your accounts and data are preserved. When you upgrade from 0.3.0 or older, SUM asks for a master password and encrypts the existing accounts; export a backup first. Before changing folders or browsers, export a JSON backup first. Installing from another folder or a browser store creates a separate extension ID and separate storage.

## Usage

| Action | How |
| --- | --- |
| Add an account | **Add** → Steam login and password. Enter a Steam Guard code or approve the sign-in in the Steam mobile app. Import a `.maFile` with **Import maFile**. |
| Open an isolated session | **Open** or the arrow icon on the account row. |
| Set as main browser account | Person icon: applies the account's cookies to the normal browser session and reloads open Steam tabs. Does not switch the desktop Steam client. |
| Refresh avatar, name, and background | Circular arrows icon next to **Open**, or **⋯** → **Refresh profile**. |
| Re-login | Sign-in icon to the left of the avatar, **⋯** menu, or **Re-login** in the account details dialog. |
| Steam Guard, bookmarks, management | Click the account's name or avatar. |
| Unlock with a PIN | **Security** → **Use a PIN**. By default the master password is still asked once after a browser restart. |
| Lock automatically | **Security** → **Lock automatically**. SUM never locks by itself while isolated Steam tabs are open. |
| Lock, change the master password, erase all data | **Security**, or the padlock in the header to lock. |
| Switch language | Click **EN / RU** in the top-right header. |

### Backups

**Export:** **Backup** → **Download .json**. The file contains logins, **passwords, Steam Guard secrets**, cookies, and saved `localStorage`. Set an optional **File password** to encrypt the file (`AES-256-GCM`, key derived with `PBKDF2-SHA256`). A forgotten password cannot be recovered. Without a password, everything is stored in plain text — protect the file like your passwords. The file is generated locally and never sent anywhere.

**Import:** **Choose .json**, enter the password if encrypted (**Decrypt**), review the list (`Add` / `Update` / `Existing`), and click **Import**. Existing accounts are skipped by default; enable **Update matching accounts** to overwrite matches. The entire file is validated before applying (limit: 20 MB and 1,000 accounts). If total data exceeds 20 MB on export, the largest `localStorage` entries are omitted while passwords, secrets, and cookies are always kept, and the extension notifies you.

## Security and Limitations

- Accounts, passwords, secrets, and sessions are stored only in encrypted form: `AES-256-GCM`, with a key derived from the master password (`PBKDF2-SHA256`, 600,000 iterations). The key stays in browser memory until you lock SUM or close the browser. Encryption does not protect against malware running on your computer while SUM is unlocked.
- The PIN does not replace the master password: it encrypts the key. By default the encrypted key is kept only in browser memory. If you turn off **Ask for the master password after a browser restart**, it is saved on disk, and someone who copies your browser profile could guess a short PIN. After 5 wrong attempts the PIN stops working until you enter the master password.
- Locking closes isolated tabs. If you sign in to a saved account in a normal tab while SUM is locked, the new session is picked up after unlocking.
- Data is sent only to Steam. See the [Privacy Policy](PRIVACY.md).
- Signing out in a normal Steam tab or signing in to another account does not overwrite the previous main account's saved session. However, if Steam revokes the session token server-side upon sign-out, you will need **Re-login**. If the new account is already in your list, it becomes the main browser account. Incognito sign-ins do not affect the main profile.
- Content scripts only receive data for their own tab, without passwords, secrets, or `HttpOnly` cookies. Full export is restricted to extension pages.
- Network permissions are limited to Steam and its subdomains (`steamcommunity.com`, `steampowered.com`, `steam.tv`). Bookmarks to third-party sites open with the browser's normal session.
- Cookies, `document.cookie`, `localStorage`, and `sessionStorage` are isolated per managed tab. `IndexedDB`, `Cache Storage`, and site service workers are not isolated — these are not full browser profiles.
- Tabs opened directly by a site via `window.open` may send their first request before isolation rules apply. Open accounts through the extension for reliable isolation.
- After a full browser restart, isolated tabs must be opened again.

## Sources

[Chrome: Migrating from blocking webRequest](https://developer.chrome.com/docs/extensions/develop/migrate/blocking-web-requests), [Chromium: DNR and webRequest order](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/extensions/browser/api/declarative_net_request/README.md), [Steam: Web API Service Interfaces and input_json](https://partner.steamgames.com/doc/webapi_overview#Service_Interfaces), [steam-session: Authentication flow](https://github.com/DoctorMcKay/node-steam-session).

This project is not affiliated with Valve or Steam. Use on your own accounts at your own risk.

---

[English](#sum--steam-user-manager) | Русский

## Русская версия

Расширение Manifest V3 для Chrome и Edge 120+: несколько аккаунтов Steam в одном браузере, отдельные сессии во вкладках, коды Steam Guard и мобильные подтверждения. Работает только на сайтах Steam, Node.js для использования не нужен.

Интерфейс доступен на **английском** и **русском** языках (определяется автоматически по языку браузера и переключается в любой момент кнопкой **EN / RU** в шапке).

### Возможности

- **Список аккаунтов** с аватаром, уровнем и анимированным фоном профиля (учитывает настройку уменьшения движения в системе). Поиск по имени и логину (клавиша `/`).
- **Быстрые кнопки:** слева от аватара — сделать аккаунт основным в браузере, открыть в новой вкладке, войти заново; справа — **Открыть**, **Обновить профиль** и меню **⋯**.
- **Отдельные сессии.** **Открыть** создаёт вкладку со своими cookies и `localStorage` выбранного аккаунта; остальные аккаунты и основная сессия браузера не затрагиваются.
- **Steam Guard:** код с таймером и копированием по клику. Нужен `shared_secret` (можно импортировать из `.maFile`).
- **Подтверждения** обменов и торговой площадки в отдельном окне (нужны `identity_secret` и `device_id`).
- **Ссылки аккаунта:** до 18 закладок на аккаунт, очистка данных сайтов Steam.
- **Резервная копия:** экспорт и импорт всех аккаунтов одним JSON-файлом с предварительным просмотром и необязательным шифрованием паролем.
- **Мастер-пароль:** всё, что хранит SUM, зашифровано на вашем устройстве. Вводить его нужно один раз после запуска браузера.
- **PIN-код и автоблокировка:** открывайте SUM коротким PIN-кодом вместо мастер-пароля и блокируйте его через выбранное время.

### Установка

1. Скачайте репозиторий (**Code → Download ZIP**) или клонируйте его и распакуйте в постоянную папку.
2. Откройте `chrome://extensions` (Edge: `edge://extensions`).
3. Включите **Режим разработчика** → **Загрузить распакованное расширение** → выберите папку с `manifest.json`.
4. Закрепите расширение на панели браузера.
5. Откройте SUM, прочитайте, что он хранит, и придумайте мастер-пароль. **Восстановить его нельзя**, поэтому храните и резервную копию.

**Обновление:** замените файлы в той же папке и нажмите кнопку обновления на карточке расширения. Данные сохранятся. При обновлении с 0.3.0 и старше SUM попросит придумать мастер-пароль и зашифрует имеющиеся аккаунты; сначала сделайте резервную копию. При смене папки или браузера сначала экспортируйте JSON-копию. Установка из другой папки или из магазина расширений имеет отдельный идентификатор и отдельное хранилище.

### Использование

| Действие | Как |
| --- | --- |
| Добавить аккаунт | **Добавить** → логин и пароль. Код Steam Guard можно ввести или подтвердить вход в приложении Steam. `.maFile` импортируется кнопкой **Импорт maFile**. |
| Открыть отдельную сессию | **Открыть** или иконка со стрелкой на строке аккаунта. |
| Сделать основным | Иконка человечка: cookies аккаунта ставятся в обычную сессию, открытые вкладки Steam перезагружаются. Клиент Steam на компьютере не переключается. |
| Обновить аватар, ник и фон | Иконка с круговыми стрелками рядом с **Открыть** или **⋯** → **Обновить профиль**. |
| Войти заново | Иконка входа слева от аватара, пункт меню **⋯** или кнопка в карточке аккаунта. |
| Steam Guard, ссылки, управление | Нажмите на имя или аватар аккаунта. |
| Входить по PIN-коду | **Защита** → **Использовать PIN-код**. По умолчанию после перезапуска браузера один раз запрашивается мастер-пароль. |
| Блокировать автоматически | **Защита** → **Блокировать автоматически**. Пока открыты изолированные вкладки Steam, SUM сам не блокируется. |
| Заблокировать, сменить мастер-пароль, стереть данные | Раздел **Защита**; заблокировать можно и замком в шапке. |
| Переключить язык | Нажмите **EN / RU** в правом верхнем углу окна. |

#### Резервные копии

**Экспорт:** **Резервная копия** → **Скачать .json**. Файл содержит логины, **пароли, секреты Steam Guard**, cookies и сохранённый `localStorage`. Задайте пароль для файла, чтобы зашифровать его (`AES-256-GCM`, ключ из пароля через `PBKDF2-SHA256`). Забытый пароль восстановить нельзя. Без пароля всё хранится в открытом виде: берегите такой файл так же, как сами пароли. Файл создаётся на устройстве и никуда не отправляется.

**Импорт:** **Выбрать .json**, ввести пароль, если файл зашифрован (**Расшифровать**), проверить список (`Добавить` / `Обновить` / `Уже есть`), **Импортировать**. По умолчанию существующие аккаунты пропускаются; обновление включается отдельной галочкой. Файл проверяется целиком до применения; ошибка в любой записи отменяет весь импорт (лимит 20 МБ и 1 000 аккаунтов). Если данные не помещаются в 20 МБ, при экспорте из копии исключается самый крупный `localStorage`, и расширение об этом сообщает (пароли, секреты и cookies сохраняются всегда).

### Безопасность и ограничения

- Аккаунты, пароли, секреты и сессии хранятся только в зашифрованном виде: `AES-256-GCM`, ключ получается из мастер-пароля (`PBKDF2-SHA256`, 600 000 итераций). Ключ остаётся в памяти браузера, пока вы не заблокируете SUM или не закроете браузер. Шифрование не защищает от вредоносных программ на компьютере, пока SUM разблокирован.
- PIN-код не заменяет мастер-пароль: им зашифрован ключ. По умолчанию зашифрованный ключ хранится только в памяти браузера. Если выключить «Запрашивать мастер-пароль после перезапуска браузера», он сохраняется на диск, и тот, кто скопирует профиль браузера, сможет подобрать короткий PIN-код. После 5 неверных попыток PIN-код не работает, пока вы не введёте мастер-пароль.
- При блокировке изолированные вкладки закрываются. Если войти в сохранённый аккаунт в обычной вкладке, пока SUM заблокирован, новая сессия подхватится после разблокировки.
- Данные передаются только Steam. См. [политику конфиденциальности](PRIVACY.md#политика-конфиденциальности).
- Если выйти в обычной вкладке Steam или войти под другим аккаунтом, расширение не меняет сохранённую сессию прежнего основного аккаунта. Но если сам Steam при выходе отзовёт её, понадобится **Войти заново**. Если новый аккаунт есть в списке, основным станет он. Вход в режиме инкогнито на основной профиль не влияет.
- Content scripts получают данные только своей вкладки, без паролей, секретов и `HttpOnly` cookies. Полный экспорт доступен только страницам самого расширения.
- Сетевые разрешения ограничены Steam и его поддоменами (`steamcommunity.com`, `steampowered.com`, `steam.tv`). Ссылки на сторонние сайты открываются с обычной сессией этих сайтов.
- Разделяются cookies и `document.cookie`, `localStorage`, `sessionStorage` вкладок. `IndexedDB`, `Cache Storage` и service workers сайтов не разделяются — это не отдельные профили браузера.
- Вкладки, открытые самим сайтом через `window.open`, могут сделать первый запрос до установки правил. Для надёжной изоляции открывайте аккаунты через расширение.
- После полного перезапуска браузера отдельные вкладки нужно открывать заново.

### Источники

[Chrome: переход с блокирующих webRequest](https://developer.chrome.com/docs/extensions/develop/migrate/blocking-web-requests), [Chromium: порядок DNR и webRequest](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/extensions/browser/api/declarative_net_request/README.md), [Steam: сервисные методы и input_json](https://partner.steamgames.com/doc/webapi_overview#Service_Interfaces), [steam-session: процесс входа](https://github.com/DoctorMcKay/node-steam-session).

Проект не связан с Valve и Steam. Используйте на своих аккаунтах и на свой риск.
