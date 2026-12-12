// SPDX-License-Identifier: AGPL-3.0-or-later
package io.sparxilium.clickprobe;

import io.papermc.paper.connection.PlayerGameConnection;
import io.papermc.paper.event.player.PlayerCustomClickEvent;
import net.kyori.adventure.key.Key;
import net.kyori.adventure.nbt.api.BinaryTagHolder;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.event.ClickEvent;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.plugin.java.JavaPlugin;

/**
 * Sends chat buttons that only a real click can trigger (Paper click callbacks and
 * 1.21.6+ custom click actions) and reports each click it receives, so ABMPT-TestDummy's
 * click-chat can be checked end to end. Also logs every inventory click and drag
 * (click type, action, slot, hotbar button) so click-window can be checked against
 * what the server sees. Development use only.
 */
public final class ClickProbe extends JavaPlugin implements Listener {

    @Override
    public void onEnable() {
        getServer().getPluginManager().registerEvents(this, this);
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        Component buttons = Component.text("ClickProbe: ")
            .append(button("[Callback]", ClickEvent.callback(audience ->
                audience.sendMessage(Component.text("probe: callback ok", NamedTextColor.GREEN)))))
            .append(Component.space())
            .append(button("[None]", ClickEvent.custom(Key.key("probe", "none"))))
            .append(Component.space())
            .append(button("[Str]", ClickEvent.custom(Key.key("probe", "str"), BinaryTagHolder.binaryTagHolder("\"hello\""))))
            .append(Component.space())
            .append(button("[Int]", ClickEvent.custom(Key.key("probe", "int"), BinaryTagHolder.binaryTagHolder("7"))))
            .append(Component.space())
            .append(button("[Compound]", ClickEvent.custom(Key.key("probe", "compound"),
                BinaryTagHolder.binaryTagHolder("{choice:2,name:\"x\",ratio:1.5d,list:[1,2,3]}"))));
        sender.sendMessage(buttons);
        return true;
    }

    private static Component button(String label, ClickEvent<?> click) {
        return Component.text(label, NamedTextColor.AQUA).clickEvent(click);
    }

    @EventHandler
    public void onCustomClick(PlayerCustomClickEvent event) {
        if (!event.getIdentifier().namespace().equals("probe")) return;
        BinaryTagHolder tag = event.getTag();
        String report = "probe: custom id=" + event.getIdentifier().asString()
            + " tag=" + (tag == null ? "none" : tag.string());
        getLogger().info(report);
        if (event.getCommonConnection() instanceof PlayerGameConnection game) {
            game.getPlayer().sendMessage(Component.text(report, NamedTextColor.GREEN));
        }
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onInventoryClick(InventoryClickEvent event) {
        getLogger().info("probe: inventory click who=" + event.getWhoClicked().getName()
            + " click=" + event.getClick() + " action=" + event.getAction()
            + " slot=" + event.getRawSlot() + " hotbar=" + event.getHotbarButton()
            + " cancelled=" + event.isCancelled());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onInventoryDrag(InventoryDragEvent event) {
        getLogger().info("probe: inventory drag who=" + event.getWhoClicked().getName()
            + " type=" + event.getType() + " slots=" + event.getRawSlots()
            + " cancelled=" + event.isCancelled());
    }
}
