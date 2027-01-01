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
import org.json.JSONArray;

public class StudySetsWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
        appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_sets_list);
    }

    public static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        boolean dark = WidgetStore.isDarkWidget(context);
        int alpha = WidgetStore.getAlpha255(context);
        int titleColor = dark ? Color.parseColor("#FFF2F3F7") : Color.parseColor("#FF16171C");
        int mutedColor = dark ? Color.parseColor("#99F2F3F7") : Color.parseColor("#8A16171C");

        JSONArray sets = WidgetStore.getStudySets(context);
        String headerText = sets.length() > 0 ? (sets.length() + " 个学习集") : "学习集";

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_study_sets);
        views.setImageViewResource(
            R.id.widget_bg_image,
            dark ? R.drawable.widget_bg_dark : R.drawable.widget_bg_light
        );
        views.setInt(R.id.widget_bg_image, "setImageAlpha", alpha);

        views.setTextViewText(R.id.widget_sets_title, headerText);
        views.setTextColor(R.id.widget_sets_title, titleColor);
        views.setTextColor(R.id.widget_sets_empty, mutedColor);

        Intent homeIntent = WidgetStore.buildAppLaunchIntent(context);
        homeIntent.setData(Uri.parse("philosophique://widget/sets/home/" + appWidgetId));
        int immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent homePi = PendingIntent.getActivity(context, 4000 + appWidgetId, homeIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_sets_title, homePi);

        Intent svcIntent = new Intent(context, StudySetsWidgetService.class);
        svcIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        svcIntent.setData(Uri.parse(svcIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_sets_list, svcIntent);
        views.setEmptyView(R.id.widget_sets_list, R.id.widget_sets_empty);

        Intent templateIntent = WidgetStore.buildAppLaunchIntent(context);
        templateIntent.setData(Uri.parse("philosophique://widget/sets/item/" + appWidgetId));
        int mutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent templatePi = PendingIntent.getActivity(context, 5000 + appWidgetId, templateIntent, mutableFlags);
        views.setPendingIntentTemplate(R.id.widget_sets_list, templatePi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}
