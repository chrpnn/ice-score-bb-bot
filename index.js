import { Telegraf, Markup } from "telegraf";
import { createClient } from "@supabase/supabase-js";
import "dotenv/config";
import http from "http";

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_KEY
);
const bot = new Telegraf(process.env.BOT_TOKEN);
const sessions = {};

// команда /start
bot.start((ctx) => {
    ctx.reply(`Привет, ${ctx.from.first_name}! 🏒
Я бот для записи статистики.
Напиши /add чтобы внести результат.
Напиши /stats чтобы увидеть статистику.`);
});

// команда /add
bot.command("add", (ctx) => {
    const userId = ctx.from.id;
    sessions[userId] = { step: 1 };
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

        if (!data || data.length === 0)
            return ctx.reply("Статистика пока пуста.");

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
            grouped[tgId].game_counter += 1; // одна запись = одна игра
        });

        const sorted = Object.values(grouped).sort((a, b) => {
            if (b.goals !== a.goals) return b.goals - a.goals;
            return b.assists - a.assists;
        });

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

// обработка текстовых ответов
bot.on("text", async (ctx) => {
    const userId = ctx.from.id;
    const text = ctx.message.text.trim();

    if (!sessions[userId]) return;
    const session = sessions[userId];

    if (session.step === 1) {
        session.goals = parseInt(text) || 0;
        session.step = 2;
        ctx.reply("Сколько сделал пасов?");
    } else if (session.step === 2) {
        session.assists = parseInt(text) || 0;
        session.step = 3;

        // показываем выбор даты (7 последних дней)
        const today = new Date();
        const buttons = [];

        for (let i = 0; i < 7; i++) {
            const d = new Date(today);
            d.setDate(today.getDate() - i);
            const isoDate = d.toISOString().split("T")[0];
            const formatted = d.toLocaleDateString("ru-RU", {
                day: "2-digit",
                month: "2-digit",
            });
            buttons.push([
                Markup.button.callback(formatted, `date_${isoDate}`),
            ]);
        }

        ctx.reply(
            "Когда была игра? (выбери дату)",
            Markup.inlineKeyboard(buttons)
        );
    }
});

// обработка кнопок
bot.on("callback_query", async (ctx) => {
    const userId = ctx.from.id;
    const session = sessions[userId];
    const data = ctx.callbackQuery.data;

    if (!session) return ctx.answerCbQuery("Начни с /add");

    // выбран день игры
    if (data.startsWith("date_")) {
        session.game_day = data.replace("date_", "");
        session.step = 4;

        await ctx.answerCbQuery();
        await ctx.editMessageText(
            `📅 Дата игры: ${session.game_day}\n\nПроверь данные:\n` +
                `Шайбы: ${session.goals}\nПасы: ${session.assists}\n\nВсе верно?`,
            Markup.inlineKeyboard([
                [
                    Markup.button.callback("✅ Да, записать", "confirm"),
                    Markup.button.callback("🔁 Нет, заново", "restart"),
                ],
            ])
        );
    }

    // подтверждение
    if (data === "confirm") {
        await ctx.answerCbQuery();

        const { error } = await supabase.from("stats").insert([
            {
                tg_id: userId.toString(),
                name: ctx.from.first_name,
                username: ctx.from.username || null,
                goals: session.goals,
                assists: session.assists,
                game_day: session.game_day, // 👈 сюда записываем дату игры
            },
        ]);

        if (error) {
            console.error(error);
            ctx.editMessageText("Ошибка при сохранении 😔");
        } else {
            ctx.editMessageText(
                `✅ Записано!\n📅 ${session.game_day}\nШайбы: ${session.goals}\nПасы: ${session.assists}\n\nНапиши /stats чтобы посмотреть статистику.`
            );
        }

        delete sessions[userId];
    }

    // перезапуск
    if (data === "restart") {
        await ctx.answerCbQuery();
        delete sessions[userId];
        ctx.editMessageText("🔁 Давай начнем заново! Напиши /add");
    }
});

bot.launch();
console.log("✅ Бот запущен и готов принимать статистику!");

// фейковый сервер для Render
http.createServer((req, res) => {
    res.end("Bot is running");
}).listen(process.env.PORT || 3000, () => {
    console.log("Слушаем порт", process.env.PORT || 3000);
});
