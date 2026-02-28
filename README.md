# mesh-diary

CLI для электронного дневника МЭШ (Московская электронная школа, school.mos.ru).

Расписание, оценки, домашка, посещения — из терминала.

## Установка

```bash
git clone https://github.com/anthropics/mesh-diary.git
cd mesh-diary
npm install
```

## Настройка

1. Скопируй шаблон конфига:
   ```bash
   cp config.example.json config.json
   ```

2. Заполни `config.json` — добавь детей с их `student_id`, `profile_id`, `person_id`.

3. Скопируй `children.example.md` в `children.md` и заполни данными своих детей (для интеграции с OpenClaw).

4. Авторизуйся:
   ```bash
   node cli.js login <ребёнок>
   ```
   Потребуется логин/пароль mos.ru и SMS-код.

## SOCKS-прокси

МЭШ API доступен только из России. Если ты за границей, укажи SOCKS5-прокси в `config.json`:

```json
{
  "socks_proxy": "127.0.0.1:1080"
}
```

Без прокси — оставь поле пустым или удали его.

## Использование

```bash
node cli.js schedule <ребёнок> [--days N]   # расписание (N дней вперёд)
node cli.js marks    <ребёнок> [--days N]   # оценки (N дней назад)
node cli.js homework <ребёнок> [--days N]   # домашка (N дней вперёд)
node cli.js visits   <ребёнок>              # посещения сегодня
node cli.js summary  <ребёнок>              # сводка
node cli.js refresh  [ребёнок]              # обновить токен
node cli.js children                        # список детей
```

Ребёнка можно указать по имени или алиасу из конфига.

## Авто-обновление токена

Токен МЭШ живёт ~10 дней. CLI автоматически обновляет его при 401. Для cron:

```bash
# crontab -e
0 */12 * * * cd /path/to/mesh-diary && node cli.js refresh >> refresh.log 2>&1
```

## Родительский токен

Несколько детей могут использовать один родительский токен. Укажи `"parent": "ключ_родителя"` и `"token": "USE_PARENT"` у ребёнка — токен будет браться из родительской записи.

## OpenClaw

Этот репозиторий работает как скилл для [OpenClaw](https://github.com/anthropics/openclaw). Файл `SKILL.md` описывает команды, `children.md` (gitignored) содержит данные конкретных детей.

## API

МЭШ API получен реверс-инжинирингом мобильного приложения «Дневник МЭШ». Источники: [OctoDiary](https://github.com/OctoDiary), dnevniklib.

## Лицензия

MIT
