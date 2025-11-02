import { Telegraf } from "telegraf";
import { createClient } from "@supabase/supabase-js";
import "dotenv/config";
import http from "http";

// создаём подключение к Supabase
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_KEY
);

// создаём бота
const bot = new Telegraf(process.env.BOT_TOKEN);

// временное хранилище для шагов пользователей
const sessions = {};

// команда /start
bot.start((ctx) => {
    ctx.reply(`Привет, ${ctx.from.first_name}! 🏒
Я бот для записи статистики. Напиши /add чтобы внести результат. Напиши /stats чтобы увидеть статистику.`);
});

// команда /add
bot.command("add", (ctx) => {
    const userId = ctx.from.id;
    sessions[userId] = { step: 1 }; // первый шаг
    ctx.reply("Выбрана комната: Ветераны НХЛ.\nСколько шайб ты забил?");
});

// команда /stats
bot.command("stats", async (ctx) => {
    try {
        const { data, error } = await supabase.from("stats").select("*");

        if (error) {
            console.error(error);
            return ctx.reply("Ошибка при получении статистики 😔");
        }

        if (!data || data.length === 0) {
            return ctx.reply("Статистика пока пуста.");
        }

        // группируем данные по пользователю
        const grouped = {};
        data.forEach((item) => {
            const tgId = item.tg_id;
            if (!grouped[tgId]) {
                grouped[tgId] = {
                    name: item.name,
                    username: item.username || null,
                    goals: 0,
                    assists: 0,
                    game_counter: 0,
                };
            }
            grouped[tgId].goals += Number(item.goals) || 0;
            grouped[tgId].assists += Number(item.assists) || 0;
            grouped[tgId].game_counter += Number(item.game_counter) || 0;
        });

        // сортировка по шайбам, потом по пасам
        const sorted = Object.values(grouped).sort((a, b) => {
            if (b.goals !== a.goals) return b.goals - a.goals;
            return b.assists - a.assists;
        });

        // формируем читаемый текст
        let message = "🏒 Топ игроков:\n\n";
        sorted.forEach((item, index) => {
            message += `${index + 1}. ${item.name} (@${
                item.username || "нет"
            }) — Шайбы: ${item.goals}, Пасы: ${item.assists}, Игры: ${
                item.game_counter
            }\n`;
        });

        ctx.reply(message);
    } catch (err) {
        console.error(err);
        ctx.reply("Произошла ошибка 😔");
    }
});

// обработка ответов
bot.on("text", async (ctx) => {
    const userId = ctx.from.id;
    const text = ctx.message.text;

    // если пользователь не начал команду /add
    if (!sessions[userId]) return;

    const session = sessions[userId];

    // шаг 1 — ввод шайб
    if (session.step === 1) {
        session.goals = parseInt(text) || 0;
        session.step = 2;
        ctx.reply("Сколько сделал пасов?");
    }
    // шаг 2 — ввод пасов
    else if (session.step === 2) {
        session.assists = parseInt(text) || 0;

        // сохраняем данные в Supabase
        const { error } = await supabase.from("stats").insert([
            {
                tg_id: ctx.from.id.toString(),
                name: ctx.from.first_name,
                username: ctx.from.username || null,
                goals: session.goals,
                assists: session.assists,
            },
        ]);

        if (error) {
            console.error(error);
            ctx.reply("Ошибка при сохранении 😔");
        } else {
            ctx.reply(
                `✅ Записано!\nШайбы: ${session.goals}\nПасы: ${session.assists}\n /stats - посмотреть статистику`
            );
        }

        // удаляем данные сессии
        delete sessions[userId];
    }
});

bot.launch();
console.log("✅ Бот запущен и готов принимать статистику!");

// Фейковый сервер для Render Web Service
http.createServer((req, res) => {
    res.end("Bot is running");
}).listen(process.env.PORT || 3000, () => {
    console.log("Слушаем порт", process.env.PORT || 3000);
});
