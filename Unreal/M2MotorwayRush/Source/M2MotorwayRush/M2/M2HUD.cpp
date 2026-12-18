// M-2 Motorway Rush - on-screen HUD and menus.
#include "M2HUD.h"
#include "M2Director.h"
#include "M2Road.h"
#include "M2DrivingTest.h"   // [DrivingTest]
#include "Engine/Canvas.h"
#include "Engine/Engine.h"
#include "Engine/Font.h"
#include "CanvasItem.h"
#include "EngineUtils.h"
#include "Engine/TextureRenderTarget2D.h"

void AM2HUD::Text(const FString& S, float X, float Y, const FLinearColor& C, float Scale, bool bCenter, bool bBig)
{
	UFont* Font = bBig ? GEngine->GetLargeFont() : GEngine->GetMediumFont();
	FCanvasTextItem Item(FVector2D(X, Y), FText::FromString(S), Font, C);
	Item.Scale = FVector2D(Scale * U, Scale * U);
	Item.bCentreX = bCenter;
	Item.EnableShadow(FLinearColor(0, 0, 0, 0.8f), FVector2D(2, 2));
	Canvas->DrawItem(Item);
}

void AM2HUD::Panel(float X, float Y, float W, float H, const FLinearColor& C)
{
	FCanvasTileItem T(FVector2D(X, Y), FVector2D(W, H), C);
	T.BlendMode = SE_BLEND_Translucent;
	Canvas->DrawItem(T);
}

void AM2HUD::Bar(float X, float Y, float W, float H, float Fill, const FLinearColor& C)
{
	Panel(X, Y, W, H, FLinearColor(0, 0, 0, 0.55f));
	Panel(X + 2, Y + 2, (W - 4) * FMath::Clamp(Fill, 0.f, 1.f), H - 4, C);
}

	// left door mirror (cockpit): a mirror-shaped inset at the left edge, like glancing at the left mirror
void AM2HUD::DrawLeftMirror(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY; U = H / 1080.f;
	if (UTextureRenderTarget2D* LM = D->GetLeftMirror())
	{
		const float MW = 220 * U, MH = 138 * U, MX = 20 * U, MYp = H * 0.43f;
		Panel(MX - 6 * U, MYp - 6 * U, MW + 12 * U, MH + 12 * U, FLinearColor(0.03f, 0.03f, 0.03f, 0.96f));
		DrawTexture(LM, MX, MYp, MW, MH, 1.f, 0.f, -1.f, 1.f);
		Text(TEXT("L"), MX + 10 * U, MYp + 6 * U, FLinearColor(1, 1, 1, 0.6f), 0.8f);
	}
}

void AM2HUD::DrawHUD()
{
	Super::DrawHUD();
	if (!Canvas) return;
	Clock += GetWorld()->GetDeltaSeconds();
	U = Canvas->ClipY / 1080.f;
	if (!Director.IsValid())
	{
		for (TActorIterator<AM2Director> It(GetWorld()); It; ++It) { Director = *It; break; }
		if (!Director.IsValid()) return;
	}
	AM2Director* D = Director.Get();

	// [DrivingTest] the test yard draws its own HUD (M2DrivingTest.cpp)
	if (D->bTestMode)
	{
		if (D->DrivingTest) D->DrivingTest->DrawHUD(this, Canvas);
		DrawLeftMirror(D);
		return;
	}

	// camera flash
	if (D->CameraFlash > 0) Panel(0, 0, Canvas->ClipX, Canvas->ClipY, FLinearColor(1, 1, 1, D->CameraFlash * 0.7f));

	switch (D->State)
	{
	case EM2RaceState::Menu: DrawMenu(D); break;
	case EM2RaceState::Countdown:
		DrawRace(D);
		Text(FString::FromInt(FMath::Max(1, FMath::CeilToInt(D->Countdown))), Canvas->ClipX * 0.5f, Canvas->ClipY * 0.3f, FLinearColor(1, 0.85f, 0.2f), 5.f, true, true);
		break;
	case EM2RaceState::Racing: DrawRace(D); break;
	case EM2RaceState::Busted: DrawRace(D); DrawBusted(D); break;
	case EM2RaceState::Finished: DrawRace(D); DrawResults(D); break;
	}

	// messages (centre)
	float MY = Canvas->ClipY * 0.2f;
	for (const FM2Message& M : D->Messages)
	{
		if (M.Text.IsEmpty()) continue;
		const float A = FMath::Clamp((M.Duration - M.Time) * 2.f, 0.f, 1.f);
		FLinearColor C = M.Color; C.A = A;
		Text(M.Text, Canvas->ClipX * 0.5f, MY, C, M.bBig ? 2.2f : 1.4f, true, M.bBig);
		MY += (M.bBig ? 70.f : 40.f) * U;
	}
	if (D->bPaused) DrawPause(D);
}

void AM2HUD::DrawPause(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	Panel(0, 0, W, H, FLinearColor(0, 0, 0, 0.6f));
	Text(TEXT("PAUSED"), W * 0.5f, H * 0.12f, FLinearColor(1, 0.85f, 0.2f), 2.6f, true, true);
	float Y = H * 0.25f;
	for (int32 i = 0; i < (int32)EM2PauseItem::Count; ++i)
	{
		const bool bSel = i == D->PauseIndex;
		if (bSel) Panel(W * 0.5f - 300 * U, Y - 6 * U, 600 * U, 44 * U, FLinearColor(0.9f, 0.6f, 0.05f, 0.4f));
		Text(D->PauseItemText((EM2PauseItem)i), W * 0.5f, Y, bSel ? FLinearColor(1, 0.95f, 0.5f) : FLinearColor::White, 1.4f, true);
		Y += 50 * U;
	}
	Text(TEXT("Up/Down: choose    Left/Right: change    Enter: select    Esc: resume"), W * 0.5f, Y + 20 * U, FLinearColor(0.8f, 0.8f, 0.8f), 1.0f, true);
}

void AM2HUD::DrawPump(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	const float PW = 560 * U, PH = 300 * U, X = W * 0.5f - PW * 0.5f, Y = H * 0.36f;
	Panel(X, Y, PW, PH, FLinearColor(0.02f, 0.05f, 0.03f, 0.85f));
	Panel(X, Y, PW, 50 * U, FLinearColor(0.02f, 0.45f, 0.15f, 1));
	Text(TEXT("SERVICE AREA PUMP"), W * 0.5f, Y + 10 * U, FLinearColor::White, 1.5f, true, true);
	const int32 Litres = FMath::RoundToInt(D->FuelCapL - D->FuelL);
	const TArray<FString> Lines = {
		FString::Printf(TEXT("1   Petrol (fill %d L)     Rs %d"), Litres, FMath::RoundToInt(Litres * 264.61f)),
		FString::Printf(TEXT("2   Hi-Octane (+nitro)     Rs %d"), FMath::RoundToInt(Litres * 298.5f)),
		TEXT("3   Chai - nitro full      Rs 150"),
		TEXT("4   Samosa - +300 score    Rs 100"),
		FString::Printf(TEXT("5   Workshop repair        Rs %d"), FMath::RoundToInt(D->Damage * 12000)),
	};
	float LY = Y + 70 * U;
	for (const FString& L : Lines) { Text(L, X + 30 * U, LY, FLinearColor(0.9f, 1, 0.9f), 1.2f); LY += 38 * U; }
	Text(FString::Printf(TEXT("Wallet Rs %d   -   drive off when done (the clock is running)"), D->Wallet), W * 0.5f, LY + 4 * U, FLinearColor(0.6f, 0.9f, 0.6f), 0.95f, true);
}

void AM2HUD::DrawMenu(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	Panel(0, 0, W, H, FLinearColor(0, 0, 0, 0.45f));
	Text(TEXT("M-2 MOTORWAY RUSH"), W * 0.5f, H * 0.12f, FLinearColor(1, 0.8f, 0.15f), 3.2f, true, true);
	Text(TEXT("Lahore -> Islamabad on the real M-2  |  Unreal Engine edition"), W * 0.5f, H * 0.12f + 95 * U, FLinearColor(0.9f, 0.9f, 0.9f), 1.3f, true);
	float Y = H * 0.32f;
	for (int32 i = 0; i < D->Routes.Num(); ++i)
	{
		const bool bSel = i == D->RouteIndex;
		const FM2Route& R = D->Routes[i];
		if (bSel) Panel(W * 0.5f - 380 * U, Y - 6 * U, 760 * U, 50 * U, FLinearColor(0.9f, 0.6f, 0.05f, 0.35f));
		Text(FString::Printf(TEXT("%d   %s   (%.0f km)"), i + 1, *R.Name, R.EndKm - R.StartKm), W * 0.5f, Y, bSel ? FLinearColor(1, 0.9f, 0.4f) : FLinearColor::White, 1.5f, true);
		Y += 58 * U;
	}
	static const TCHAR* Traffic[3] = { TEXT("Light"), TEXT("Normal"), TEXT("Heavy") };
	Text(FString::Printf(TEXT("T   Traffic: %s"), Traffic[D->TrafficLevel]), W * 0.5f, Y + 20 * U, FLinearColor(0.7f, 0.9f, 1), 1.4f, true);
	Text(FString::Printf(TEXT("5   Time & weather: %s"), AM2Director::WeatherName(D->Weather)), W * 0.5f, Y + 60 * U, FLinearColor(0.7f, 0.9f, 1), 1.4f, true);
	Text(FString::Printf(TEXT("G   Fuel system: %s"), AM2Director::FuelModeName(D->FuelMode)), W * 0.5f, Y + 100 * U, FLinearColor(0.7f, 0.9f, 1), 1.4f, true);
	Text(FString::Printf(TEXT("Wallet  Rs %d"), D->Wallet), W * 0.5f, Y + 150 * U, FLinearColor(0.5f, 1, 0.5f), 1.4f, true);
	const float Pulse = 0.6f + 0.4f * FMath::Sin(Clock * 4.f);
	Text(TEXT("Press ENTER to ride"), W * 0.5f, Y + 210 * U, FLinearColor(1, 1, 1, Pulse), 2.f, true, true);
	Text(TEXT("L   Driving test yard  (DLIMS L-shape, parking, slalom, 3-point turn)"), W * 0.5f, Y + 275 * U, FLinearColor(0.6f, 1, 0.7f), 1.3f, true);   // [DrivingTest]
	Text(TEXT("W/S or arrows: gas/brake   A/D: steer   Space: handbrake   Shift/N: nitro   H: horn   P: pull over   R: reset car"),
		W * 0.5f, H - 100 * U, FLinearColor(0.85f, 0.85f, 0.85f), 1.0f, true);
	Text(TEXT("C: camera (chase / far / hood / cockpit / bumper / TV)   Q/E: look left/right   V: look back   B: mirror   Esc: pause   M: mute   F: fullscreen"),
		W * 0.5f, H - 70 * U, FLinearColor(0.85f, 0.85f, 0.85f), 1.0f, true);
	Text(TEXT("Watch for stray dogs, speed cameras and the Motorway Police. Refuel by stopping in a green bay at a service area."),
		W * 0.5f, H - 40 * U, FLinearColor(0.85f, 0.85f, 0.85f), 1.0f, true);
}

void AM2HUD::DrawRace(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	const float Kmh = FMath::Abs(D->PlayerSpeed) * 3.6f;
	const bool bOver = Kmh > D->SpeedLimit + 5;

	// speed limit sign
	const FVector2D C(70 * U, 80 * U);
	FCanvasNGonItem Ring(C, FVector2D(46 * U, 46 * U), 32, FLinearColor(0.8f, 0.02f, 0.02f));
	Canvas->DrawItem(Ring);
	FCanvasNGonItem Inner(C, FVector2D(36 * U, 36 * U), 32, FLinearColor::White);
	Canvas->DrawItem(Inner);
	Text(FString::FromInt(D->SpeedLimit), C.X, C.Y - 16 * U, FLinearColor::Black, 1.5f, true, true);

	// speed
	Text(FString::Printf(TEXT("%d"), FMath::RoundToInt(Kmh)), 140 * U, 40 * U, bOver ? FLinearColor(1, 0.3f, 0.25f) : FLinearColor::White, 2.6f, false, true);
	Text(TEXT("km/h"), 140 * U, 120 * U, FLinearColor(0.8f, 0.8f, 0.8f), 1.1f);

	// route progress
	const double Km = FM2RoadData::SToKm(D->PlayerS);
	const double EndKm = FM2RoadData::SToKm(D->RouteEndS());
	Text(FString::Printf(TEXT("km %.1f  /  %.1f"), Km, EndKm), 30 * U, 160 * U, FLinearColor::White, 1.2f);
	if (!D->NextPlaceName.IsEmpty())
		Text(FString::Printf(TEXT("Next: %s  %.1f km"), *D->NextPlaceName, D->NextPlaceKm), 30 * U, 190 * U, FLinearColor(0.6f, 1, 0.6f), 1.1f);

	// bars
	Text(TEXT("NITRO"), 30 * U, 230 * U, FLinearColor(0.5f, 0.8f, 1), 1.0f);
	Bar(110 * U, 232 * U, 220 * U, 18 * U, D->Nitro, FLinearColor(0.2f, 0.6f, 1));
	Text(TEXT("DAMAGE"), 30 * U, 258 * U, FLinearColor(1, 0.6f, 0.5f), 1.0f);
	Bar(110 * U, 260 * U, 220 * U, 18 * U, D->Damage, FLinearColor(1, 0.25f + 0.5f * (1 - D->Damage), 0.1f));
	if (D->bFuelOn)
	{
		const float F = D->FuelL / FMath::Max(1.f, D->FuelCapL);
		const bool bLow = F < 0.16f;
		Text(TEXT("FUEL"), 30 * U, 286 * U, bLow ? FLinearColor(1, 0.4f, 0.2f) : FLinearColor(1, 0.9f, 0.5f), 1.0f);
		Bar(110 * U, 288 * U, 220 * U, 18 * U, F, bLow ? FLinearColor(1, 0.2f, 0.1f) : FLinearColor(1, 0.8f, 0.2f));
		if (bLow && FMath::Fmod(Clock, 0.8f) < 0.5f) Text(TEXT("LOW FUEL"), 345 * U, 284 * U, FLinearColor(1, 0.3f, 0.2f), 1.1f, false, true);
		if (D->NextPumpKm >= 0) Text(FString::Printf(TEXT("Next pump  %.1f km"), D->NextPumpKm), 30 * U, 314 * U, FLinearColor(0.9f, 0.9f, 0.6f), 1.0f);
	}

	// gear + rev bar (bottom right)
	{
		const FString G = D->Gear < 0 ? TEXT("R") : (D->Gear == 0 ? TEXT("N") : FString::FromInt(D->Gear));
		Text(G, W - 170 * U, H - 150 * U, FLinearColor::White, 2.6f, true, true);
		Text(TEXT("GEAR"), W - 170 * U, H - 70 * U, FLinearColor(0.7f, 0.7f, 0.7f), 0.9f, true);
		const float Rev = FMath::Clamp(D->Rpm / 7000.f, 0.f, 1.f);
		Bar(W - 320 * U, H - 40 * U, 300 * U, 16 * U, Rev, Rev > 0.85f ? FLinearColor(1, 0.2f, 0.1f) : FLinearColor(0.3f, 0.9f, 0.4f));
	}

	// rear-view mirror (top centre, flipped like a real mirror)
	if (D->ShowScreenMirror())
	{
		const float MW = 460 * U, MH = 135 * U, MX = W * 0.5f - MW * 0.5f, MYp = 12 * U;
		Panel(MX - 5 * U, MYp - 5 * U, MW + 10 * U, MH + 10 * U, FLinearColor(0.02f, 0.02f, 0.02f, 0.95f));
		DrawTexture(D->GetMirrorTexture(), MX, MYp, MW, MH, 1.f, 0.f, -1.f, 1.f);
	}
	DrawLeftMirror(D);
	if (D->bAtPump) DrawPump(D);
	else if (D->bOutOfFuel && FMath::Abs(D->PlayerSpeed) < 1.5f)
		Text(TEXT("Out of fuel:  press T to call a tow to the next service area (Rs 3,500)"), W * 0.5f, H * 0.62f, FLinearColor(1, 0.8f, 0.3f), 1.4f, true);

	// score (top right)
	Text(FString::Printf(TEXT("%d"), FMath::RoundToInt(D->Score)), W - 260 * U, 30 * U, FLinearColor(1, 0.85f, 0.2f), 2.2f, false, true);
	if (D->Combo > 1) Text(FString::Printf(TEXT("COMBO x%d"), D->Combo), W - 230 * U, 110 * U, FLinearColor(0.3f, 0.9f, 1), 1.4f);
	Text(FString::Printf(TEXT("Close calls %d"), D->CloseCalls), W - 230 * U, 145 * U, FLinearColor(0.85f, 0.85f, 0.85f), 1.1f);
	Text(FString::Printf(TEXT("Rs %d"), D->Wallet), W - 230 * U, 175 * U, FLinearColor(0.5f, 1, 0.5f), 1.1f);
	Text(FString::Printf(TEXT("%d:%02d"), FMath::FloorToInt(D->RaceTime / 60), FMath::FloorToInt(FMath::Fmod(D->RaceTime, 60.f))), W - 230 * U, 205 * U, FLinearColor::White, 1.1f);

	// wanted level
	if (D->Stars > 0)
	{
		const bool bFlash = FMath::Fmod(Clock, 0.4f) < 0.2f;
		for (int32 i = 0; i < 5; ++i)
		{
			const FLinearColor Col = i < D->Stars ? (bFlash ? FLinearColor(1, 0.1f, 0.1f) : FLinearColor(0.2f, 0.4f, 1)) : FLinearColor(0.2f, 0.2f, 0.2f, 0.6f);
			const float SY = D->ShowScreenMirror() ? 185.f : 50.f;
			FCanvasNGonItem Star(FVector2D(W * 0.5f - 100 * U + i * 50 * U, SY * U), FVector2D(18 * U, 18 * U), 5, Col);
			Canvas->DrawItem(Star);
		}
		Text(TEXT("MOTORWAY POLICE"), W * 0.5f, (D->ShowScreenMirror() ? 213.f : 78.f) * U, FLinearColor(1, 1, 1), 1.0f, true);
	}

	// warnings
	float WY = H - 200 * U;
	if (D->bPullOverHint && D->State == EM2RaceState::Racing)
	{
		Text(TEXT("Police signalling you to stop:  press P or stop on the shoulder"), W * 0.5f, WY, FLinearColor(1, 1, 0.3f), 1.4f, true);
		WY -= 40 * U;
	}
	if (D->bDogWarning && FMath::Fmod(Clock, 0.5f) < 0.3f)
	{
		Text(TEXT("! STRAY DOG AHEAD !"), W * 0.5f, WY, FLinearColor(1, 0.55f, 0.1f), 1.8f, true, true);
		WY -= 50 * U;
	}
	if (D->bRadarWarning)
		Text(TEXT("RADAR AHEAD  -  slow down"), W * 0.5f, WY, FLinearColor(1, 0.3f, 0.3f), 1.4f, true);
}

void AM2HUD::DrawBusted(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	const float PW = 640 * U, PH = (260 + D->Offences.Num() * 34) * U;
	const float X = W * 0.5f - PW * 0.5f, Y = H * 0.3f;
	Panel(X, Y, PW, PH, FLinearColor(0.95f, 0.95f, 0.92f, 0.95f));
	Panel(X, Y, PW, 56 * U, FLinearColor(0.02f, 0.3f, 0.12f, 1));
	Text(TEXT("NH&MP  E-CHALLAN"), W * 0.5f, Y + 10 * U, FLinearColor::White, 1.7f, true, true);
	float LY = Y + 80 * U;
	for (const FM2Offence& O : D->Offences)
	{
		Text(FString::Printf(TEXT("%s   Rs %d"), *O.What, O.Rupees), X + 30 * U, LY, FLinearColor(0.1f, 0.1f, 0.1f), 1.15f);
		LY += 34 * U;
	}
	Text(FString::Printf(TEXT("Wanted surcharge   Rs %d"), D->Stars * 1500), X + 30 * U, LY, FLinearColor(0.1f, 0.1f, 0.1f), 1.15f);
	LY += 50 * U;
	Text(FString::Printf(TEXT("TOTAL FINE   Rs %d"), D->BustFine), X + 30 * U, LY, FLinearColor(0.7f, 0.05f, 0.05f), 1.6f, false, true);
	LY += 60 * U;
	Text(TEXT("Press ENTER to continue"), W * 0.5f, LY, FLinearColor(0.2f, 0.2f, 0.2f), 1.1f, true);
}

void AM2HUD::DrawResults(AM2Director* D)
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	Panel(0, 0, W, H, FLinearColor(0, 0, 0, 0.55f));
	Text(TEXT("FINISHED!"), W * 0.5f, H * 0.12f, FLinearColor(1, 0.85f, 0.2f), 3.f, true, true);
	Text(D->Routes[D->RouteIndex].Name, W * 0.5f, H * 0.12f + 90 * U, FLinearColor::White, 1.4f, true);
	float Y = H * 0.32f;
	for (const FString& L : D->ResultLines)
	{
		Text(L, W * 0.5f, Y, FLinearColor::White, 1.4f, true);
		Y += 44 * U;
	}
	Text(TEXT("ENTER: back to menu"), W * 0.5f, Y + 30 * U, FLinearColor(0.8f, 0.9f, 1), 1.4f, true);
}
