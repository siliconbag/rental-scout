# Security and privacy / Безопасность и приватность

## English

- Routine replies are a separate per-session browser permission. Check exact names, aliases and linked properties first. A shared display name may address the wrong person. Revoke in the panel. Disabling the bridge does not stop browser replies.

- [Browser handoff](docs/browser.md) runs a separate local Chromium profile. Exclude `.local/private-browser` from backups and shared drives. Protect it like an active login. MCP access requires explicit sharing and ends with the grant. Run only one browser session and one transport per conversation.

- Run on a trusted single-user machine. Keep the loopback binding and existing Host checks. Set `SCOUT_PASSWORD` for owner and optionally `SCOUT_USERS` to a JSON object mapping household aliases to unique passwords. With no owner password the local interface grants owner privileges. For remote use, prefer an authenticated tunnel to localhost. Never expose this service directly to the Internet.
- Household users can vote, comment and read the catalog including addresses, evidence, descriptions and media, which may themselves contain contacts. The contact field, raw inbox, action queue and events are owner-only. The CLI has owner rights. Keep agents behind the constrained adapter. Local storage is unencrypted. Protect the Docker host, backups, logs and shell history.
- Keep secrets only in the private environment. Limit providers and permissions. AI can receive messages, household details or images. Google can receive coordinates, calendar data and selected listing fields. External media and tile providers see browser requests. Only use trusted feeds, destinations and media. Avoid protected documents and private media of bystanders. Restrict egress, spending and retention at the host and provider.
- Stop both services after unexpected activity, revoke the affected credentials, preserve private audit records and reconcile the last send or calendar write before resuming. Report issues privately to the maintainer with synthetic reproduction steps. Never include credentials, raw logs, screenshots or private URLs in a report.

## Русский

- Автоответы требуют отдельного разрешения в панели браузера на каждый сеанс. Проверьте имена и привязки к домам. Совпадение имен может привести к ошибке в выборе адресата. Для отзыва доступа остановите наблюдение в панели. Отключение шлюза не останавливает браузерные ответы.

- [Управление браузером](docs/browser.ru.md) использует отдельный локальный профиль Chromium. Исключите `.local/private-browser` из резервных копий и общих дисков. Защитите его как активную сессию. Доступ MCP требует отдельного согласия и завершается вместе с передачей. Для каждого диалога используйте только один сеанс и один способ подключения.

- Запускайте на доверенном компьютере. Сохраните локальный адрес и проверку Host. Задайте `SCOUT_PASSWORD` владельца и при необходимости `SCOUT_USERS` в виде JSON-объекта с псевдонимами и разными паролями семьи. Без пароля владельца локальный интерфейс дает полные права. Для удаленного доступа используйте защищенный туннель к localhost. Не публикуйте сервис напрямую в интернете.
- Участники семьи видят адреса, доказательства, описание, комментарии и медиа, в которых могут встречаться контакты. Они могут голосовать и комментировать. Отдельное поле контакта, переписка, очередь и журнал доступны владельцу. Консоль имеет права владельца. Агентам выделяйте ограниченный адаптер. Локальная база не зашифрована. Защитите компьютер, резервные копии, логи и историю команд.
- Храните секреты в закрытом окружении. Ограничьте права и список поставщиков. ИИ может получить сообщения, состав семьи и изображения. Google получает координаты, данные календаря или выбранные поля объявлений. Серверы карт и медиа видят запросы браузера. Доверяйте только проверенным источникам и адресатам. Не загружайте личные документы и частные изображения посторонних. Ограничьте сетевой доступ, расходы и сроки хранения.
- При подозрительной активности остановите оба процесса, отзовите затронутые ключи, сохраните журнал в защищенном месте и проверьте последние отправки и события. Сообщайте о проблемах владельцу проекта лично, используя вымышленные примеры без логов, снимков экрана, ключей и частных ссылок.
