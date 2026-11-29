<?php

namespace Tests\Feature;

use App\Mail\GuestMessage;
use App\Models\BlockedDate;
use App\Models\Booking;
use App\Models\CleaningTask;
use App\Models\Payment;
use App\Models\Property;
use App\Models\Room;
use App\Models\Tenant;
use App\Models\User;
use App\Services\AvailabilityService;
use App\Services\CleaningService;
use App\Services\OperationsService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** A guest's whole journey (request, downpayment, arrival, stay, departure, review) and what the front desk must not be able to get wrong. */
class CheckInToCheckOutTest extends TestCase
{
    use RefreshDatabase;

    private Tenant $tenant;

    private Room $house;

    private Room $hall;

    private Room $resort;

    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        Mail::fake();
        Storage::fake('local');
        $this->travelTo(today()->setTime(9, 0));
        $this->tenant = Tenant::create(['name' => 'AC Villa', 'slug' => 'ac-villa', 'business_name' => 'AC Villa', 'business_phone' => '0917 000 0000',
            'status' => 'ACTIVE', 'subscription_status' => 'ACTIVE', 'subscription_ends_at' => now()->addYear()]);
        $settings = $this->tenant->settings;
        $settings['payment_methods']['gcash'] = [...$settings['payment_methods']['gcash'], 'enabled' => true, 'account_name' => 'AC Villa', 'account_number' => '0927 493 1583'];
        $this->tenant->update(['settings' => [...$settings, 'deposit_percent' => 50, 'balance_due_days' => 0, 'service_fee_percent' => 0, 'manual_payment_hours' => 48]]);
        $property = Property::create(['tenant_id' => $this->tenant->id, 'name' => 'AC Villa', 'slug' => 'ac-villa', 'city' => 'Mabinay', 'province' => 'Negros Oriental', 'status' => 'PUBLISHED']);
        $unit = fn (string $slug, string $name, int $rate, int $max, array $extra = []) => Room::create(['tenant_id' => $this->tenant->id, 'property_id' => $property->id,
            'name' => $name, 'slug' => $slug, 'quantity' => 1, 'maximum_occupancy' => $max, 'base_guests' => $max, 'base_rate' => $rate, 'cleaning_fee' => 0, 'active' => true, ...$extra]);
        $this->house = $unit('ah-room-1', 'AH Room 1', 3500, 8);
        $this->hall = $unit('function-hall', 'Function Hall', 7000, 50, ['kind' => 'venue']);
        $this->resort = $unit('whole-resort', 'Whole Resort', 38000, 60, ['whole_property' => true]);
        $this->owner = User::create(['name' => 'Owner', 'email' => 'owner@example.com', 'password' => 'secret-password', 'role' => 'ADMIN', 'tenant_id' => $this->tenant->id]);
    }

    private function day(int $days): string
    {
        return today()->addDays($days)->toDateString();
    }

    /** A booking already on the books, in any state. */
    private function booking(Room $room, int $in, int $out, string $status = 'CONFIRMED', array $extra = []): Booking
    {
        return Booking::create(['tenant_id' => $room->tenant_id, 'property_id' => $room->property_id, 'room_id' => $room->id, 'reference' => 'ACV-'.fake()->unique()->bothify('########'),
            'guest_name' => fake()->unique()->firstName(), 'guest_email' => fake()->unique()->safeEmail(), 'guest_phone' => '+639171234567', 'guests' => 2, 'source' => 'walk_in',
            'check_in' => $this->day($in), 'check_out' => $this->day($out), 'status' => $status, 'payment_status' => 'UNPAID', 'total' => 3500 * ($out - $in), 'deposit_amount' => 1750, ...$extra]);
    }

    private function paid(Booking $booking, ?float $amount = null): Booking
    {
        Payment::create(['tenant_id' => $booking->tenant_id, 'booking_id' => $booking->id, 'method' => 'cash', 'provider' => 'manual', 'status' => 'PAID',
            'amount' => $amount ?? $booking->total, 'reference' => 'PAY-'.fake()->unique()->bothify('######'), 'paid_at' => now()]);

        return tap($booking)->syncPaymentStatus();
    }

    private function receipt(Booking $booking, ?string $batch = null): Payment
    {
        $booking->update(['payment_status' => 'PENDING']);

        return Payment::create(['tenant_id' => $booking->tenant_id, 'booking_id' => $booking->id, 'method' => 'gcash', 'provider' => 'manual', 'status' => 'PENDING',
            'amount' => 1750, 'reference' => 'PAY-'.fake()->unique()->bothify('######'), 'proof_path' => 'payment-proofs/x.jpg', 'batch' => $batch]);
    }

    private function move(Booking $booking, string $status, array $extra = [])
    {
        return $this->actingAs($this->owner)->put("/admin/bookings/{$booking->id}/status", ['status' => $status, ...$extra]);
    }

    private function tasks(int $day)
    {
        return app(CleaningService::class)->forDay($this->tenant->id, CarbonImmutable::parse($this->day($day)), $this->tenant->fresh()->settings);
    }

    // ---- The whole journey ----

    public function test_a_guest_goes_from_request_to_review(): void
    {
        $guest = User::create(['name' => 'Maria Santos', 'email' => 'maria@example.com', 'password' => 'secret-password', 'role' => 'GUEST', 'phone' => '+639171234567']);
        $this->actingAs($guest)->post('/bookings', ['items' => [['room_id' => $this->house->id, 'check_in' => $this->day(2), 'check_out' => $this->day(4), 'guests' => 4]],
            'guest_name' => 'Maria Santos', 'guest_phone' => '0917 123 4567', 'guest_email' => 'maria@example.com'])->assertSessionHasNoErrors();
        $booking = Booking::firstOrFail();
        $this->assertSame('PENDING', $booking->status);

        $this->move($booking, 'AWAITING_PAYMENT')->assertSessionHasNoErrors();
        $this->actingAs($guest)->post("/booking/{$booking->reference}/proof", ['method' => 'gcash', 'proof' => UploadedFile::fake()->image('r.jpg')])->assertSessionHasNoErrors();
        $this->actingAs($this->owner)->put('/admin/payments/'.Payment::firstOrFail()->id.'/review', ['decision' => 'approve'])->assertSessionHasNoErrors();
        $this->assertSame(['CONFIRMED', 'PARTIALLY_PAID'], [$booking->fresh()->status, $booking->fresh()->payment_status]);

        // Arrival day: collect the balance, check in.
        $this->travel(2)->days();
        $this->post("/admin/bookings/{$booking->id}/payments", ['amount' => 3500, 'method' => 'cash'])->assertSessionHasNoErrors();
        $this->move($booking, 'CHECKED_IN')->assertSessionHasNoErrors();

        // A room charge has to be settled before check-out.
        $this->post('/admin/pos/sales', ['lines' => [['name' => 'Broken glass', 'price' => 150, 'quantity' => 1]], 'payment_method' => 'room_charge', 'booking_id' => $booking->id])->assertSessionHasNoErrors();
        $this->travel(2)->days();
        $this->move($booking, 'CHECKED_OUT')->assertSessionHasErrors('status');
        $this->post("/admin/bookings/{$booking->id}/charges/settle", ['method' => 'cash'])->assertSessionHasNoErrors();
        $this->move($booking, 'CHECKED_OUT')->assertSessionHasNoErrors();
        $this->assertCount(1, app(CleaningService::class)->forDay($this->tenant->id, CarbonImmutable::today(), $this->tenant->settings)->where('booking_id', $booking->id));
        $this->move($booking, 'COMPLETED')->assertSessionHasNoErrors();

        // The guest's own booking page offers the review, once.
        $this->actingAs($guest)->get('/booking/success/'.$booking->reference)->assertInertia(fn (Assert $page) => $page
            ->has('reviews', 1)->where('reviews.0.booking_id', $booking->id)->where('reviews.0.rating', null));
        $this->post('/account/reviews', ['booking_id' => $booking->id, 'rating' => 5, 'comment' => 'Great'])->assertSessionHasNoErrors();
        $this->get('/booking/success/'.$booking->reference)->assertInertia(fn (Assert $page) => $page->where('reviews.0.rating', 5)->where('reviews.0.approved', false));
    }

    public function test_a_review_is_only_offered_to_the_guest_of_a_completed_stay(): void
    {
        $guest = User::create(['name' => 'Maria', 'email' => 'maria@example.com', 'password' => 'secret-password', 'role' => 'GUEST', 'phone' => '+639171234567']);
        $booking = $this->booking($this->house, -2, 0, 'CHECKED_OUT', ['user_id' => $guest->id]);
        $this->actingAs($guest)->get('/booking/success/'.$booking->reference)->assertInertia(fn (Assert $page) => $page->has('reviews', 0));
        $booking->update(['status' => 'COMPLETED', 'user_id' => null]);
        $this->withSession(['booking_references' => [$booking->reference]])->get('/booking/success/'.$booking->reference)->assertInertia(fn (Assert $page) => $page->has('reviews', 0));
    }

    // ---- Check-in ----

    public function test_a_guest_cannot_be_checked_in_before_the_arrival_date(): void
    {
        $booking = $this->booking($this->house, 5, 7);
        $this->move($booking, 'CHECKED_IN')->assertSessionHasErrors('status');
        $this->assertSame('CONFIRMED', $booking->fresh()->status);
        $this->travel(5)->days();
        $this->move($booking, 'CHECKED_IN')->assertSessionHasNoErrors();
    }

    public function test_a_guest_cannot_be_marked_no_show_before_the_arrival_date(): void
    {
        $booking = $this->booking($this->house, 5, 7);
        $this->move($booking, 'NO_SHOW')->assertSessionHasErrors('status');
        $this->assertSame('CONFIRMED', $booking->fresh()->status);
    }

    public function test_the_next_guest_cannot_be_checked_in_while_the_last_one_is_still_in_the_unit(): void
    {
        $leaving = $this->paid($this->booking($this->house, -2, 0, 'CHECKED_IN'));
        $arriving = $this->booking($this->house, 0, 2);
        $response = $this->move($arriving, 'CHECKED_IN')->assertSessionHasErrors('status');
        $this->assertStringContainsString($leaving->guest_name, session('errors')->first('status'));
        $this->move($leaving, 'CHECKED_OUT')->assertSessionHasNoErrors();
        $this->move($arriving, 'CHECKED_IN')->assertSessionHasNoErrors();
    }

    public function test_the_whole_resort_cannot_be_checked_in_while_one_unit_still_has_a_guest(): void
    {
        $this->booking($this->house, -2, 0, 'CHECKED_IN');
        $resort = $this->booking($this->resort, 0, 1);
        $this->move($resort, 'CHECKED_IN')->assertSessionHasErrors('status');
    }

    public function test_a_unit_with_several_rooms_takes_as_many_guests_as_it_has(): void
    {
        $this->house->update(['quantity' => 2]);
        $this->booking($this->house, -1, 1, 'CHECKED_IN');
        $second = $this->booking($this->house, 0, 1);
        $this->move($second, 'CHECKED_IN')->assertSessionHasNoErrors();
        $third = $this->booking($this->house, 0, 1);
        $this->move($third, 'CHECKED_IN')->assertSessionHasErrors('status');
    }

    // ---- Check-out ----

    public function test_checking_out_with_an_unpaid_balance_has_to_be_confirmed(): void
    {
        $booking = $this->paid($this->booking($this->house, -1, 0, 'CHECKED_IN'), 1750);
        $this->move($booking, 'CHECKED_OUT')->assertSessionHasErrors('status');
        $this->assertSame('CHECKED_IN', $booking->fresh()->status);
        $this->move($booking, 'CHECKED_OUT', ['with_balance' => true])->assertSessionHasNoErrors();
        $this->assertSame('CHECKED_OUT', $booking->fresh()->status);
        $this->assertDatabaseHas('audit_logs', ['entity_id' => $booking->id, 'action' => 'booking.checked_out_with_balance']);
    }

    public function test_a_balance_left_at_check_out_can_still_be_collected_after_the_stay_is_completed(): void
    {
        $booking = $this->paid($this->booking($this->house, -1, 0, 'CHECKED_IN'), 1750);
        $this->move($booking, 'CHECKED_OUT', ['with_balance' => true]);
        $this->move($booking, 'COMPLETED')->assertSessionHasNoErrors();
        $this->post("/admin/bookings/{$booking->id}/payments", ['amount' => 1750, 'method' => 'gcash'])->assertSessionHasNoErrors();
        $this->assertSame(['COMPLETED', 'PAID'], [$booking->fresh()->status, $booking->fresh()->payment_status]);
    }

    // ---- Receipts and money ----

    public function test_cancelling_a_booking_closes_the_receipt_waiting_to_be_checked(): void
    {
        $booking = $this->booking($this->house, 5, 6, 'AWAITING_PAYMENT', ['expires_at' => now()->addDay()]);
        $payment = $this->receipt($booking);
        $this->move($booking, 'CANCELLED')->assertSessionHasNoErrors();
        $this->assertSame(['FAILED', 'UNPAID'], [$payment->fresh()->status, $booking->fresh()->payment_status]);
        $this->get('/admin/bookings')->assertInertia(fn (Assert $page) => $page->where('counts.verify', 0)->where('summary.to_verify', 0));
    }

    public function test_one_facility_cancelled_does_not_block_the_receipt_of_the_others(): void
    {
        $extra = ['group_code' => 'GRP-TEST', 'expires_at' => now()->addDay()];
        $house = $this->booking($this->house, 5, 6, 'AWAITING_PAYMENT', $extra);
        $hall = $this->booking($this->hall, 5, 6, 'AWAITING_PAYMENT', $extra);
        $first = $this->receipt($house, 'PB-1');
        $second = $this->receipt($hall, 'PB-1');
        // Left over from before cancelling closed receipts.
        $house->update(['status' => 'CANCELLED']);
        $this->actingAs($this->owner)->put("/admin/payments/{$second->id}/review", ['decision' => 'approve'])->assertSessionHasNoErrors();
        $this->assertSame(['CANCELLED', 'CONFIRMED'], [$house->fresh()->status, $hall->fresh()->status]);
        $this->assertSame(['FAILED', 'PAID'], [$first->fresh()->status, $second->fresh()->status]);
    }

    public function test_a_stuck_receipt_on_a_cancelled_booking_can_be_rejected_but_not_approved(): void
    {
        $booking = $this->booking($this->house, 5, 6, 'CANCELLED');
        $payment = $this->receipt($booking);
        $this->actingAs($this->owner)->put("/admin/payments/{$payment->id}/review", ['decision' => 'approve'])->assertSessionHasErrors();
        $this->put("/admin/payments/{$payment->id}/review", ['decision' => 'reject'])->assertSessionHasNoErrors();
        $this->assertSame('FAILED', $payment->fresh()->status);
    }

    public function test_a_partial_downpayment_keeps_the_dates_held(): void
    {
        $booking = $this->booking($this->house, 5, 6, 'AWAITING_PAYMENT', ['expires_at' => now()->addMinutes(5)]);
        $this->actingAs($this->owner)->post("/admin/bookings/{$booking->id}/payments", ['amount' => 500, 'method' => 'cash'])->assertSessionHasNoErrors();
        $this->travel(1)->hours();
        $this->artisan('bookings:expire-holds');
        $this->assertSame('AWAITING_PAYMENT', $booking->fresh()->status);
    }

    public function test_a_receipt_waiting_past_the_hold_still_shows_on_the_calendar(): void
    {
        $booking = $this->booking($this->house, 1, 2, 'AWAITING_PAYMENT', ['expires_at' => now()->subHour()]);
        $this->receipt($booking);
        $date = CarbonImmutable::parse($this->day(1));
        $this->assertTrue(app(OperationsService::class)->bookingsAround($this->tenant->id, $date, $date)->contains('id', $booking->id));
    }

    public function test_test_payments_never_confirm_a_booking_on_the_live_site(): void
    {
        $booking = $this->booking($this->house, 5, 6, 'PENDING', ['expires_at' => now()->addDay()]);
        $this->app['env'] = 'production';
        $this->assertNotContains('mock', array_column(app(\App\Payments\PaymentService::class)->options($this->tenant->fresh()), 'method'));
        $this->assertNull(app(\App\Payments\PaymentService::class)->gateway($this->tenant->fresh(), 'mock'));
        $this->app['env'] = 'testing';
        $this->assertSame('PENDING', $booking->fresh()->status);
    }

    // ---- Cleaning ----

    public function test_the_cleaning_follows_a_stay_that_was_extended(): void
    {
        $booking = $this->paid($this->booking($this->house, -1, 1, 'CHECKED_IN'));
        $this->assertCount(1, $this->tasks(1));
        $this->actingAs($this->owner)->put("/admin/bookings/{$booking->id}/extend", ['check_out' => $this->day(3)])->assertSessionHasNoErrors();
        $this->assertCount(0, $this->tasks(1));
        $this->assertCount(1, $this->tasks(3));
        $this->assertSame(1, CleaningTask::where('booking_id', $booking->id)->count());
    }

    public function test_a_deleted_booking_leaves_no_cleaning_behind(): void
    {
        $booking = $this->booking($this->house, -1, 0, 'CONFIRMED');
        $this->assertCount(1, $this->tasks(0));
        $booking->update(['status' => 'CANCELLED']);
        $booking->delete();
        $this->assertCount(0, $this->tasks(0));
    }

    public function test_an_event_is_cleaned_and_leaves_on_its_own_day(): void
    {
        $event = $this->booking($this->hall, 0, 1);
        $this->assertCount(1, $this->tasks(0)->where('booking_id', $event->id));
        $this->assertCount(0, $this->tasks(1)->where('booking_id', $event->id));
        $ops = app(OperationsService::class);
        $this->assertCount(1, $ops->day($this->tenant->id, CarbonImmutable::today(), $this->tenant->settings)['departures']);
        $this->assertCount(0, $ops->day($this->tenant->id, CarbonImmutable::today()->addDay(), $this->tenant->settings)['departures']);
    }

    // ---- What guests are told ----

    public function test_emails_give_the_times_and_day_of_this_booking(): void
    {
        $event = $this->booking($this->hall, 5, 6, 'AWAITING_PAYMENT', ['expires_at' => now()->addDay(), 'check_in_time' => '10:00', 'check_out_time' => '15:30']);
        $this->move($event, 'CONFIRMED')->assertSessionHasNoErrors();
        $day = today()->addDays(5)->format('D, M j, Y');
        Mail::assertSent(GuestMessage::class, fn (GuestMessage $mail) => str_contains($mail->body, "Check-in: {$day} from 10:00 AM") && str_contains($mail->body, "Check-out: {$day} by 3:30 PM"));
    }

    public function test_the_confirmation_leaves_out_a_facility_that_was_declined(): void
    {
        $extra = ['group_code' => 'GRP-TEST', 'guest_email' => 'maria@example.com', 'expires_at' => now()->addDay()];
        $house = $this->booking($this->house, 5, 6, 'PENDING', $extra);
        $hall = $this->booking($this->hall, 5, 6, 'PENDING', [...$extra, 'total' => 7000]);
        $this->move($hall, 'CANCELLED')->assertSessionHasNoErrors();
        $this->move($house, 'CONFIRMED')->assertSessionHasNoErrors();
        Mail::assertSent(GuestMessage::class, fn (GuestMessage $mail) => str_contains($mail->subjectLine, 'is confirmed')
            && str_contains($mail->body, 'AH Room 1') && ! str_contains($mail->body, 'Function Hall') && str_contains($mail->body, 'Total: ₱3,500.00'));
    }

    public function test_the_guest_page_does_not_carry_the_front_desk_notes(): void
    {
        $booking = $this->booking($this->house, 5, 6, 'CONFIRMED', ['notes' => 'Difficult guest, watch the minibar']);
        $this->withSession(['booking_references' => [$booking->reference]]);
        $this->get('/booking/success/'.$booking->reference)->assertOk()->assertDontSee('Difficult guest');
        $booking->update(['status' => 'PENDING', 'expires_at' => now()->addDay()]);
        $this->get('/checkout/'.$booking->reference)->assertOk()->assertDontSee('Difficult guest');
    }

    // ---- Calendar ----

    public function test_a_unit_cannot_be_blocked_while_the_whole_resort_is_booked(): void
    {
        $this->booking($this->resort, 5, 7);
        $this->actingAs($this->owner)->post('/admin/calendar/blocks', ['room_id' => $this->house->id, 'starts_on' => $this->day(5), 'ends_on' => $this->day(6), 'reason' => 'Repairs'])
            ->assertSessionHasErrors('starts_on');
        $this->assertSame(0, BlockedDate::count());
    }

    public function test_a_lapsed_request_for_a_past_date_cannot_be_reopened(): void
    {
        $booking = $this->booking($this->house, -2, -1, 'EXPIRED');
        $this->actingAs($this->owner)->put("/admin/bookings/{$booking->id}/hold")->assertSessionHasErrors('status');
        $this->assertSame('EXPIRED', $booking->fresh()->status);
    }
}
