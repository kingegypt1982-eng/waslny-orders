import { Body, Controller, Get, Param, Patch, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CaptainStatus } from '@prisma/client';
import type { Response } from 'express';
import { basename } from 'path';
import { IsBoolean } from 'class-validator';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AdminSection, AdminAny, CurrentAdminAccess, OwnerOnly, AuditRead } from './admin-access.decorators';
import { AdminPermissionGuard } from './admin-permission.guard';
import type { AdminAccessSnapshot } from './admin-access.decorators';
import { AdminOrderDto } from './dto/admin-order.dto';
import { AdminCaptainsQueryDto } from './dto/admin-captains-query.dto';
import { AdminCaptainsMapQueryDto } from './dto/admin-captains-map-query.dto';
import { AdminCaptainRejectDto } from './dto/admin-captain-reject.dto';
import { AdminDocumentReuploadDto } from './dto/admin-document-reupload.dto';
import { AdminOrdersQueryDto } from './dto/admin-orders-query.dto';
import { AdminTransactionsQueryDto } from './dto/admin-transactions-query.dto';
import { UpdatePricingDto } from './dto/update-pricing.dto';
import { AdminTopUpsQueryDto } from '../topups/dto/admin-topups-query.dto';
import { AdminAcknowledgementsQueryDto } from './dto/admin-acknowledgements-query.dto';
import { AdminCommissionRefundsQueryDto } from './dto/admin-commission-refunds-query.dto';
import { streamStoredObject } from '../storage/stream-response';
import { AdminService } from './admin.service';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { AdminNotificationsQueryDto } from './dto/admin-notifications-query.dto';
import { TopUpsService } from '../topups/topups.service';
import { AdminAdvancesQueryDto } from './dto/admin-advances-query.dto';
import { AdminAdvanceRequestsQueryDto } from './dto/admin-advance-requests-query.dto';
import { ApproveAdvanceRequestDto } from './dto/approve-advance-request.dto';
import { RejectAdvanceRequestDto } from './dto/reject-advance-request.dto';
import { CreateCaptainAdvanceDto } from './dto/create-captain-advance.dto';
import { CloseCaptainAdvanceDto } from './dto/close-captain-advance.dto';

class SuspendDto { @IsBoolean() suspended: boolean; }

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly adminNotifications: AdminNotificationsService,
    private readonly topUps: TopUpsService,
  ) {}

  @Get('dashboard')
  @AdminAny()
  dashboard(@CurrentAdminAccess() access: AdminAccessSnapshot) { return this.admin.dashboard(access); }
  @Get('orders')
  @AdminSection('OPERATIONS')
  orders(@Query() query: AdminOrdersQueryDto) { return this.admin.orders(query); }
  @Get('orders/:id/events')
  @AdminSection('OPERATIONS')
  orderEvents(@Param('id') id: string) { return this.admin.getOrderEvents(id); }
  @Get('orders/:id/proofs')
  @AdminSection('OPERATIONS')
  orderProofs(@Param('id') id: string) { return this.admin.orderProofs(id); }
  @Get('orders/:id/invoice')
  @AdminSection('OPERATIONS')
  orderInvoice(@Param('id') id: string) { return this.admin.orderInvoice(id); }
  @Get('orders/:id/invoice/photo')
  @AdminSection('OPERATIONS')
  @AuditRead()
  async orderInvoicePhoto(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.admin.orderInvoicePhoto(id);
    return streamStoredObject(res, file);
  }
  @Get('orders/:id/chat')
  @AdminSection('OPERATIONS')
  @AuditRead()
  orderChat(@Param('id') id: string) { return this.admin.getOrderChat(id); }
  @Get('acknowledgements')
  @AdminSection('OPERATIONS')
  acknowledgements(@Query() query: AdminAcknowledgementsQueryDto) { return this.admin.acknowledgements(query); }
  @Patch('orders/:id')
  @AdminSection('OPERATIONS') updateOrder(@Param('id') id: string, @Body() body: AdminOrderDto, @CurrentUser() user: { id: string }) {
    return this.admin.updateOrder(id, body, user.id);
  }
  @Get('captains')
  @AdminSection('CAPTAINS')
  captains(@Query() query: AdminCaptainsQueryDto) { return this.admin.captains(query); }
  // Must stay before `captains/:userId`, otherwise Express treats "map" as an id.
  @Get('captains/map')
  @AdminSection('OPERATIONS')
  captainsMap(@Query() query: AdminCaptainsMapQueryDto) { return this.admin.captainsMap(query); }
  @Get('captains/:userId')
  @AdminSection('CAPTAINS')
  captain(@Param('userId') userId: string) { return this.admin.captain(userId); }
  @Get('captains/:userId/documents/:type')
  @AdminSection('CAPTAINS')
  @AuditRead()
  async captainDocument(
    @Param('userId') userId: string,
    @Param('type') type: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.admin.captainDocument(userId, type);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.stream, {
      type: file.contentType,
      disposition: `inline; filename="${basename(file.key ?? 'document')}"`,
      ...(file.size ? { length: file.size } : {}),
    });
  }
  @Post('captains/:userId/approve')
  @AdminSection('CAPTAINS')
  approve(@Param('userId') id: string) { return this.admin.reviewCaptain(id, CaptainStatus.ACTIVE); }
  @Post('captains/:userId/reject')
  @AdminSection('CAPTAINS')
  reject(@Param('userId') id: string, @Body() body: AdminCaptainRejectDto) { return this.admin.reviewCaptain(id, CaptainStatus.REJECTED, body.reason); }
  @Post('captains/:userId/documents/:type/request-reupload')
  @AdminSection('CAPTAINS')
  requestDocumentReupload(
    @Param('userId') id: string,
    @Param('type') type: string,
    @Body() body: AdminDocumentReuploadDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.admin.requestDocumentReupload(id, type, body.reason, user.id);
  }
  @Post('captains/:userId/documents/:type/accept')
  @AdminSection('CAPTAINS')
  acceptCaptainDocument(
    @Param('userId') id: string,
    @Param('type') type: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.admin.acceptCaptainDocument(id, type, user.id);
  }
  @Post('captains/:userId/suspend')
  @AdminSection('CAPTAINS')
  suspendCaptain(@Param('userId') id: string) { return this.admin.reviewCaptain(id, CaptainStatus.SUSPENDED); }
  @Post('captains/:userId/unsuspend')
  @AdminSection('CAPTAINS')
  unsuspendCaptain(@Param('userId') id: string) { return this.admin.reviewCaptain(id, CaptainStatus.ACTIVE); }
  @Get('notifications')
  @AdminAny()
  notifications(@CurrentAdminAccess() access: AdminAccessSnapshot, @Query() query: AdminNotificationsQueryDto) {
    return this.adminNotifications.list({
      limit: query.limit,
      cursor: query.cursor,
      unreadOnly: query.unreadOnly === 'true',
    }, access.isOwner ? null : access.sections.map((row) => row.section));
  }
  @Patch('notifications/:id/read')
  @AdminAny()
  markNotificationRead(@CurrentAdminAccess() access: AdminAccessSnapshot, @Param('id') id: string) {
    return this.adminNotifications.markRead(id, access.isOwner ? null : access.sections.map((row) => row.section));
  }
  @Post('notifications/read-all')
  @AdminAny()
  markAllNotificationsRead(@CurrentAdminAccess() access: AdminAccessSnapshot) {
    return this.adminNotifications.markAllRead(access.isOwner ? null : access.sections.map((row) => row.section));
  }
  @Get('clients')
  @AdminSection('SUPPORT')
  clients() { return this.admin.clients(); }
  @Get('wallets')
  @AdminSection('FINANCE')
  wallets() { return this.admin.wallets(); }
  @Get('transactions')
  @AdminSection('FINANCE')
  transactions(@Query() query: AdminTransactionsQueryDto) { return this.admin.transactions(query); }
  @Get('advances')
  @AdminSection('FINANCE')
  advances(@Query() query: AdminAdvancesQueryDto) { return this.admin.advances(query); }
  @Get('advance-requests')
  @AdminSection('FINANCE')
  advanceRequests(@Query() query: AdminAdvanceRequestsQueryDto) { return this.admin.advanceRequests(query); }
  @Post('advance-requests/:id/approve')
  @AdminSection('FINANCE')
  approveAdvanceRequest(@Param('id') id: string, @Body() body: ApproveAdvanceRequestDto, @CurrentUser() user: { id: string }) {
    return this.admin.approveAdvanceRequest(id, user.id, body);
  }
  @Post('advance-requests/:id/reject')
  @AdminSection('FINANCE')
  rejectAdvanceRequest(@Param('id') id: string, @Body() body: RejectAdvanceRequestDto, @CurrentUser() user: { id: string }) {
    return this.admin.rejectAdvanceRequest(id, user.id, body);
  }
  @Post('captains/:userId/advances')
  @AdminSection('FINANCE')
  createAdvance(@Param('userId') userId: string, @Body() body: CreateCaptainAdvanceDto, @CurrentUser() user: { id: string }) {
    return this.admin.createAdvance(userId, body, user.id);
  }
  @Post('advances/:id/close')
  @AdminSection('FINANCE')
  closeAdvance(@Param('id') id: string, @Body() body: CloseCaptainAdvanceDto, @CurrentUser() user: { id: string }) {
    return this.admin.closeAdvance(id, body, user.id);
  }
  @Get('topups')
  @AdminSection('FINANCE')
  listTopUps(@Query() query: AdminTopUpsQueryDto) { return this.admin.topUps(query); }
  @Post('topups/:id/reconcile')
  @AdminSection('FINANCE')
  reconcileTopUp(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.topUps.reconcileTopUpByAdmin(id, user.id);
  }
  @Patch('users/:userId/suspension')
  @AdminAny()
  suspendUser(
    @CurrentUser() user: { id: string },
    @CurrentAdminAccess() access: AdminAccessSnapshot,
    @Param('userId') id: string,
    @Body() body: SuspendDto,
  ) {
    return this.admin.suspendUser(id, body.suspended, { id: user.id, access });
  }
  @Get('pricing')
  @OwnerOnly()
  pricing() { return this.admin.pricing(); }
  @Patch('pricing')
  @OwnerOnly()
  savePricing(@Body() body: UpdatePricingDto) { return this.admin.savePricing(body); }

  @Get('commission-refunds')
  @AdminSection('FINANCE')
  commissionRefunds(@Query() query: AdminCommissionRefundsQueryDto) {
    return this.admin.commissionRefunds(query);
  }

  @Post('commission-refunds/:id/refund-now')
  @AdminSection('FINANCE')
  refundCommissionRefundNow(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.admin.refundCommissionRefundCaseNow(id, user.id);
  }

  @Post('commission-refunds/:id/cancel')
  @AdminSection('FINANCE')
  cancelCommissionRefund(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.admin.cancelCommissionRefundCase(id, user.id);
  }
}