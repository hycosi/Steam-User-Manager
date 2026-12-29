English | [Русский](#политика-конфиденциальности)

# Privacy Policy

**SUM – Steam User Manager**, a browser extension. Effective 29 December 2026.

SUM has no server. It has no analytics, no advertising and no tracking. The developer never receives your data.

## What SUM stores

SUM saves the following on your device, only after you agree to it on the first screen:

- Steam logins and passwords that you enter;
- Steam Guard secrets (`shared_secret`, `identity_secret`, device ID) that you enter or import;
- Steam cookies, including login tokens, and Steam site data (`localStorage`, `sessionStorage`) of your saved accounts;
- SteamID, profile name, level, links to the profile picture and background, and the bookmarks you add.

## How it is protected

All of this is encrypted on your device with AES-256-GCM. The key is derived from your master password with PBKDF2-SHA256 (600,000 iterations). The password itself is never saved. While SUM is unlocked, the key is kept in the browser's memory; it is removed when you lock SUM or close the browser. A forgotten password cannot be recovered.

If you turn on the optional PIN, SUM also keeps a copy of the key encrypted with that PIN. By default this copy is only in the browser's memory and disappears when the browser closes. If you turn off "Ask for the master password after a browser restart", the copy is saved on your device; someone who copies your browser files could then guess a short PIN. The PIN itself is never saved. Turning the PIN off or erasing the data deletes the copy.

Only your interface language and the date of your consent are stored without encryption.

If you upgrade from version 0.3.0 or older, SUM encrypts the existing data and deletes the unencrypted copy. The browser may keep traces of deleted data in its internal files until it cleans them up.

## How it is used and where it is sent

SUM uses the data only for the features you see: signing in to Steam, opening separate account sessions, generating Steam Guard codes, handling confirmations, and showing profiles.

Data is sent only to Steam (`steamcommunity.com`, `steampowered.com`, `steam.tv`) over HTTPS. Your Steam password is also encrypted with Steam's public key before it is sent. Profile pictures and backgrounds are loaded from Steam's servers. Steam processes what it receives under [its own privacy policy](https://store.steampowered.com/privacy_agreement/).

SUM works only on Steam websites. It does not read or change other websites and does not collect your browsing history.

## Backups

A backup file is created only when you ask for it, and is saved on your device. **Without a file password it contains your passwords and secrets as plain text.** You are responsible for keeping it safe.

## Deleting your data

You can delete a single account, or everything at once with **Security → Erase all data**. Removing the extension also deletes its data. Backup files you exported must be deleted separately.

## Limited Use

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements. SUM does not sell or transfer user data to third parties, does not use it for advertising or to determine creditworthiness, and does not let people read it.

## Changes and contact

Changes to this policy are published on this page with a new date. If SUM starts to handle your data differently, it will ask for your consent again. Questions: [open an issue on GitHub](https://github.com/hycosi/Steam-User-Manager/issues). Do not include passwords, secrets or backup files.

SUM is an independent project. It is not affiliated with or endorsed by Valve. Steam is a trademark of Valve Corporation.

---

[English](#privacy-policy) | Русский

# Политика конфиденциальности

**SUM – Steam User Manager**, расширение для браузера. Действует с 29 декабря 2026 года.

У SUM нет сервера, аналитики, рекламы и слежки. Разработчик никогда не получает ваши данные.

## Что хранит SUM

SUM сохраняет на вашем устройстве следующие данные, и только после вашего согласия на первом экране:

- логины и пароли Steam, которые вы вводите;
- секреты Steam Guard (`shared_secret`, `identity_secret`, ID устройства), которые вы вводите или импортируете;
- cookies Steam, включая токены входа, и данные сайтов Steam (`localStorage`, `sessionStorage`) сохранённых аккаунтов;
- SteamID, имя профиля, уровень, ссылки на аватар и фон, а также ваши закладки.

## Как они защищены

Все эти данные зашифрованы на вашем устройстве алгоритмом AES-256-GCM. Ключ получается из мастер-пароля через PBKDF2-SHA256 (600 000 итераций). Сам пароль не сохраняется. Пока SUM разблокирован, ключ находится в памяти браузера; он удаляется, когда вы блокируете SUM или закрываете браузер. Забытый пароль восстановить нельзя.

Если вы включите необязательный PIN-код, SUM дополнительно хранит копию ключа, зашифрованную этим PIN-кодом. По умолчанию копия находится только в памяти браузера и исчезает при его закрытии. Если выключить «Запрашивать мастер-пароль после перезапуска браузера», копия сохраняется на вашем устройстве; тогда тот, кто скопирует файлы браузера, сможет подобрать короткий PIN-код. Сам PIN-код не сохраняется. При отключении PIN-кода или удалении данных копия стирается.

Без шифрования хранятся только язык интерфейса и дата вашего согласия.

При обновлении с версии 0.3.0 и старше SUM шифрует имеющиеся данные и удаляет незашифрованную копию. Следы удалённых данных могут оставаться во внутренних файлах браузера, пока он сам их не очистит.

## Как они используются и куда передаются

SUM использует данные только для видимых вам функций: вход в Steam, отдельные сессии аккаунтов, коды Steam Guard, подтверждения и показ профилей.

Данные передаются только Steam (`steamcommunity.com`, `steampowered.com`, `steam.tv`) по HTTPS. Пароль Steam перед отправкой дополнительно шифруется открытым ключом Steam. Аватары и фоны загружаются с серверов Steam. Steam обрабатывает полученное по [своей политике конфиденциальности](https://store.steampowered.com/privacy_agreement/).

SUM работает только на сайтах Steam. Он не читает и не меняет другие сайты и не собирает историю просмотров.

## Резервные копии

Файл резервной копии создаётся только по вашей команде и сохраняется на вашем устройстве. **Без пароля файла пароли и секреты лежат в нём открытым текстом.** За его сохранность отвечаете вы.

## Удаление данных

Можно удалить отдельный аккаунт или всё сразу: **Защита → Стереть все данные**. При удалении расширения его данные тоже удаляются. Экспортированные файлы нужно удалить отдельно.

## Ограниченное использование

Использование данных соответствует [правилам Chrome Web Store о пользовательских данных](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), включая требования Limited Use. SUM не продаёт и не передаёт данные третьим лицам, не использует их для рекламы или оценки кредитоспособности и не даёт людям их читать.

## Изменения и связь

Изменения публикуются на этой странице с новой датой. Если SUM начнёт обращаться с данными иначе, он снова спросит ваше согласие. Вопросы: [создайте issue на GitHub](https://github.com/hycosi/Steam-User-Manager/issues). Не прикладывайте пароли, секреты и файлы резервных копий.

SUM — независимый проект. Он не связан с Valve и не одобрен ею. Steam — товарный знак Valve Corporation.
