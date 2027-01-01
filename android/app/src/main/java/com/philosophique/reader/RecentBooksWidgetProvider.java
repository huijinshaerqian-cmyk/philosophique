package com.philosophique.reader;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;

public class RecentBooksWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
        appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_list);
    }

    public static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        boolean dark = WidgetStore.isDarkWidget(context);
        int alpha = WidgetStore.getAlpha255(context);
        int titleColor = dark ? Color.parseColor("#FFF2F3F7") : Color.parseColor("#FF16171C");
        int mutedColor = dark ? Color.parseColor("#99F2F3F7") : Color.parseColor("#8A16171C");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_recent_books);

        // Translucent One UI glass card background
        views.setImageViewResource(
            R.id.widget_bg_image,
            dark ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light
        );
        views.setInt(R.id.widget_bg_image, "setImageAlpha", alpha);

        views.setTextColor(R.id.widget_title, titleColor);
        views.setTextColor(R.id.widget_empty, mutedColor);
        views.setInt(
            R.id.widget_add_btn,
            "setBackgroundResource",
            dark ? R.drawable.widget_btn_circle_dark : R.drawable.widget_btn_circle_light
        );
        views.setImageViewResource(
            R.id.widget_add_icon,
            dark ? R.drawable.widget_ic_add_dark : R.drawable.widget_ic_add_light
        );

        // Header title opens app home
        Intent homeIntent = WidgetStore.buildAppLaunchIntent(context);
        homeIntent.setData(Uri.parse("philosophique://widget/recent/home/" + appWidgetId));
        int immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent homePi = PendingIntent.getActivity(context, 1000 + appWidgetId, homeIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_title, homePi);

        // "+" button opens app and triggers file picker immediately
        Intent addIntent = WidgetStore.buildAppLaunchIntent(context);
        addIntent.setData(Uri.parse("philosophique://widget/recent/import/" + appWidgetId));
        addIntent.putExtra(WidgetStore.EXTRA_WIDGET_ACTION, WidgetStore.ACTION_IMPORT_FILE);
        PendingIntent addPi = PendingIntent.getActivity(context, 2000 + appWidgetId, addIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_add_btn, addPi);

        // Bind scrollable RemoteViewsService list
        Intent svcIntent = new Intent(context, RecentBooksWidgetService.class);
        svcIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        svcIntent.setData(Uri.parse(svcIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_list, svcIntent);
        views.setEmptyView(R.id.widget_list, R.id.widget_empty);

        // Item click template (explicit Intent + FLAG_MUTABLE required by Android 14 for fillInIntent)
        Intent templateIntent = WidgetStore.buildAppLaunchIntent(context);
        templateIntent.setData(Uri.parse("philosophique://widget/recent/item/" + appWidgetId));
        int mutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent templatePi = PendingIntent.getActivity(context, 3000 + appWidgetId, templateIntent, mutableFlags);
        views.setPendingIntentTemplate(R.id.widget_list, templatePi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}
