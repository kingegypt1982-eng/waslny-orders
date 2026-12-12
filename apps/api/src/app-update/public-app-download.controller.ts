import { Controller, Get, Headers, Ip, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AppUpdateService } from './app-update.service';

const IOS_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>تطبيق وصلني أوردر</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#071b2d;color:#fff;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}
main{max-width:420px}
h1{font-size:22px;line-height:1.6;margin:0 0 12px}
p{color:#b9c6d1;line-height:1.7;margin:0}
</style>
</head>
<body><main>
<h1>التطبيق متاح حالياً لأندرويد، وiPhone قريباً</h1>
<p>يمكنك تحميل تطبيق وصلني أوردر الآن على أجهزة أندرويد، وسنعلن عن إصدار iPhone في أقرب وقت.</p>
</main></body>
</html>`;

const UNAVAILABLE_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>تعذر تحميل التطبيق</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#071b2d;color:#fff;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}
main{max-width:420px}
h1{font-size:22px;line-height:1.6;margin:0 0 12px}
p{color:#b9c6d1;line-height:1.7;margin:0}
</style>
</head>
<body><main>
<h1>تعذر تحميل التطبيق حاليًا</h1>
<p>التنزيل غير متاح مؤقتًا. حاول مرة أخرى لاحقًا.</p>
</main></body>
</html>`;

/**
 * Public download entry point used by the website, the QR code and the app
 * update banner. It records an aggregate click (source + device only) and then
 * redirects to the APK. iOS visitors get a short message instead of an APK.
 */
@ApiTags('App')
@Controller('public/app')
export class PublicAppDownloadController {
  constructor(private readonly appUpdate: AppUpdateService) {}

  @Get('download')
  async download(
    @Query('source') source: string | undefined,
    @Headers('user-agent') userAgent: string | undefined,
    @Ip() ip: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.appUpdate.recordDownload({
      source,
      userAgent,
      ip,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'User-Agent');

    if (result.device === 'ios') {
      res.status(200).type('text/html; charset=utf-8').send(IOS_PAGE);
      return;
    }
    if (!result.downloadUrl) {
      res.status(503).type('text/html; charset=utf-8').send(UNAVAILABLE_PAGE);
      return;
    }
    res.redirect(302, result.downloadUrl);
  }
}
