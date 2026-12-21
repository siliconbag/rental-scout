# Contributing / Участие в проекте

Use Node 24 and FFmpeg. Branch from main. Add regression tests with generated data and fake network responses. Update both guides and document every new permission. Use narrow commits. Run the commands below before review. Check staged content, filenames, Git author and history separately. The automated scan is a heuristic. Keep real data outside the tree even during debugging. See [security](SECURITY.md).

Используйте Node 24 и FFmpeg. Создайте ветку от main. Добавьте тесты на вымышленных данных с имитацией сети. Обновите инструкции на обоих языках и опишите новые права. Разделяйте изменения по смыслу. Перед проверкой выполните команды ниже. Отдельно проверьте содержимое индекса, имена файлов, автора и историю Git. Автопроверка может пропустить чувствительные данные. Не помещайте реальные материалы в проект даже для отладки. См. [безопасность](SECURITY.md).

```sh
npm ci
npm run check
npm test
npm run build
git diff --cached --check
npm run privacy
```

## CI

Run `npm run verify` locally after installing dependencies. [The workflow template](docs/ci.yml) is inactive. To enable GitHub Actions with a workflow-authorized account move it to `.github/workflows/ci.yml` and commit the move. The job installs FFmpeg and uses the same checks on Linux.

После установки зависимостей запустите `npm run verify`. [Шаблон CI](docs/ci.yml) пока отключен. Для активации GitHub Actions перенесите его в `.github/workflows/ci.yml` и сохраните изменение с правом записи рабочих процессов. Задание устанавливает FFmpeg и выполняет те же проверки в Linux.
