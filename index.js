import { Telegraf, Markup } from "telegraf";
import { createClient } from "@supabase/supabase-js";
import "dotenv/config";

// --------------------
// Supabase
// --------------------
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_KEY,
);

// --------------------
// Bot
// --------------------
const bot = new Telegraf(process.env.BOT_TOKEN);
const sessions = {};

// --------------------
// Главное меню
// --------------------
bot.start((ctx) => {
    ctx.reply(
        `Привет, ${ctx.from.first_name}! 🏒\nЯ бот для записи статистики игр.\n\nВыбери действие:`,
        Markup.inlineKeyboard([
            [Markup.button.callback("➕ Добавить игру", "add")],
            [Markup.button.callback("📊 Показать статистику", "stats")],
        ]),
    );
});

// --------------------
// /add → начало сессии
// --------------------
bot.action("add", async (ctx) => {
    const userId = ctx.from.id;
    sessions[userId] = { step: 1 };

    await ctx.answerCbQuery();
    await ctx.editMessageText(
        "Выбрана комната: Ветераны НХЛ.\n\n🏒 Сколько шайб ты забил?",
    );
});

// --------------------
// Ввод шайб и пасов
// --------------------
bot.on("text", async (ctx) => {
    const userId = ctx.from.id;
    const session = sessions[userId];
    if (!session) return;

    const text = ctx.message.text.trim();

    // шаг 1 — шайбы
    if (session.step === 1) {
        const goals = parseInt(text);
        if (isNaN(goals)) return ctx.reply("Введите число шайб (например: 3)");

        session.goals = goals;
        session.step = 2;
        return ctx.reply("🎯 Сколько сделал пасов?");
    }

    // шаг 2 — пасы
    if (session.step === 2) {
        const assists = parseInt(text);
        if (isNaN(assists))
            return ctx.reply("Введите число пасов (например: 2)");

        session.assists = assists;
        session.step = 3;

        // кнопки выбора даты (последние 7 дней)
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
            buttons.push([Markup.button.callback(formatted, `day_${isoDate}`)]);
        }

        return ctx.reply("📅 Когда была игра?", Markup.inlineKeyboard(buttons));
    }
});

// --------------------
// Обработка callback_query
// --------------------
bot.on("callback_query", async (ctx) => {
    const userId = ctx.from.id;
    const session = sessions[userId];
    const data = ctx.callbackQuery.data;

    // показать статистику
    if (data === "stats") {
        await ctx.answerCbQuery();
        return showStats(ctx);
    }

    // назад
    if (data === "back") {
        await ctx.answerCbQuery();
        return ctx.editMessageText(
            "Главное меню:",
            Markup.inlineKeyboard([
                [Markup.button.callback("➕ Добавить игру", "add")],
                [Markup.button.callback("📊 Показать статистику", "stats")],
            ]),
        );
    }

    if (!session) {
        await ctx.answerCbQuery();
        return ctx.reply("Сначала начни добавление через /start");
    }

    // выбор даты
    if (data.startsWith("day_")) {
        session.game_day = data.replace("day_", "");
        session.step = 4;

        await ctx.answerCbQuery();
        await ctx.editMessageText(
            `📅 Дата игры: ${session.game_day}\n🏒 Шайбы: ${session.goals}\n🎯 Пасы: ${session.assists}\n\nВсе верно?`,
            Markup.inlineKeyboard([
                [
                    Markup.button.callback("✅ Да, записать", "confirm"),
                    Markup.button.callback("🔁 Нет, заново", "restart"),
                ],
            ]),
        );
    }

    // подтверждение
    if (data === "confirm") {
        await ctx.answerCbQuery();

        let avatarUrl = null;
        try {
            // Берём первые 1-2 фото пользователя
            const photos = await ctx.telegram.getUserProfilePhotos(
                userId,
                0,
                1,
            );

            if (photos.total_count > 0 && photos.photos.length > 0) {
                // Берём максимальное разрешение первой фотографии
                const sizes = photos.photos[0]; // массив размеров
                const largest = sizes[sizes.length - 1]; // последнее = max size
                const fileId = largest.file_id;

                // Получаем путь к файлу на серверах Telegram
                const file = await ctx.telegram.getFile(fileId);
                avatarUrl = `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`;
            }
        } catch (err) {
            console.error("Не удалось получить аватарку:", err);
        }

        const { error } = await supabase.from("stats").insert([
            {
                tg_id: userId.toString(),
                name: ctx.from.first_name,
                username: ctx.from.username || null,
                goals: session.goals,
                assists: session.assists,
                game_day: session.game_day,
                avatar_url: avatarUrl,
            },
        ]);

        if (error) {
            console.error(error);
            await ctx.editMessageText("❌ Ошибка при сохранении 😔");
        } else {
            await ctx.editMessageText(
                `✅ Данные записаны!\n📅 ${session.game_day}\n🏒 Шайбы: ${session.goals}\n🎯 Пасы: ${session.assists}`,
                Markup.inlineKeyboard([
                    [Markup.button.callback("➕ Добавить ещё", "add")],
                    [
                        Markup.button.callback(
                            "📊 Посмотреть статистику",
                            "stats",
                        ),
                    ],
                ]),
            );
        }

        delete sessions[userId];
    }

    // перезапуск
    if (data === "restart") {
        await ctx.answerCbQuery();
        delete sessions[userId];
        await ctx.editMessageText("🔁 Хорошо, начнем заново! Напиши /add");
    }
});

// --------------------
// Функция показа статистики
// --------------------
async function showStats(ctx) {
    try {
        const { data, error } = await supabase.from("stats").select("*");
        if (error) throw error;
        if (!data || data.length === 0)
            return ctx.editMessageText("📊 Статистика пока пуста.");

        const grouped = {};
        data.forEach((item) => {
            if (!grouped[item.tg_id]) {
                grouped[item.tg_id] = {
                    name: item.name,
                    username: item.username || "—",
                    goals: 0,
                    assists: 0,
                    games: 0,
                };
            }
            grouped[item.tg_id].goals += Number(item.goals) || 0;
            grouped[item.tg_id].assists += Number(item.assists) || 0;
            grouped[item.tg_id].games += 1;
        });

        const sorted = Object.values(grouped).sort((a, b) => b.goals - a.goals);

        let msg = "🏒 Топ игроков:\n\n";
        sorted.forEach((p, i) => {
            msg += `${i + 1}. ${p.name} (@${p.username}) — 🏒 ${p.goals}, 🎯 ${p.assists}, 🕹 ${p.games}\n`;
        });

        await ctx.editMessageText(msg, {
            reply_markup: {
                inline_keyboard: [[Markup.button.callback("⬅️ Назад", "back")]],
            },
        });
    } catch (err) {
        console.error(err);
        ctx.editMessageText("Ошибка при загрузке статистики 😔");
    }
}

// --------------------
// Старт бота
// --------------------
(async () => {
    try {
        await bot.telegram.deleteWebhook();
        console.log("✅ Webhook удалён, бот будет работать через polling");

        await bot.launch();
        console.log("✅ Bot is running (polling)");
    } catch (err) {
        console.error("❌ Ошибка запуска бота:", err);
    }
})();
