// M-2 Motorway Rush - DLIMS driving-test yard (port of the browser game's public/js/ltest.js).
//
// Test space: every rule and layout number is kept in the browser game's own coordinates and metres
// (x = right, z = back, the car starts facing -z), so zones() / buildTrack() / the rule checks port line for line.
// The yard is drawn in the world scaled by Fit (>= 1) so a car bigger than the browser game's Suzuki Mehran gets the
// same clearances; the car's pose is divided by Fit before the rules see it.
// World mapping (yard actor is axis aligned):  world = Origin + (-z, x) * Fit * 100 cm.
#include "M2DrivingTest.h"
#include "M2Director.h"
#include "M2Road.h"
#include "WheeledVehiclePawn.h"
#include "ChaosWheeledVehicleMovementComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Components/BoxComponent.h"
#include "Components/TextRenderComponent.h"
#include "Components/InputComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Engine/StaticMesh.h"
#include "Engine/CollisionProfile.h"
#include "Engine/Canvas.h"
#include "Engine/Engine.h"
#include "Engine/Font.h"
#include "Engine/TextureRenderTarget2D.h"
#include "CanvasItem.h"
#include "GameFramework/HUD.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Sound/SoundBase.h"

// L-Shape corner direction as the driver faces forward: -1 = turn LEFT, +1 = turn RIGHT (as in ltest.js).
static constexpr double LTurnSide = -1.0;
static constexpr double ConeR = 0.18;          // cone base radius used for contact (m, test space)
static double M2Hyp(double A, double B) { return FMath::Sqrt(A * A + B * B); }

const AM2DrivingTest::FDiff AM2DrivingTest::Diffs[(int32)EM2TestDiff::Count] = {
	// width, armWidth, coneStep, time, hesitate, boxPad
	{ 4.2,  4.0,  2.6, 120.f, 10.f, 1.35, TEXT("Standard"), TEXT("Practice lane") },
	{ 3.35, 3.05, 2.4, 120.f, 8.f,  0.9,  TEXT("Official"), TEXT("Traffic Police lane") },
	// Exact Lahore CTO / DLIMS Punjab L-shape: 10 ft entry arm, 9 ft reverse arm, ~65 ft arms, 5 s stop limit
	{ 3.05, 2.74, 2.2, 90.f,  5.f,  0.55, TEXT("Real"),     TEXT("Lahore Official Exam") },
};

const AM2DrivingTest::FTestDef AM2DrivingTest::Tests[(int32)EM2TestKind::Count] = {
	{ TEXT("L-Shape Reverse"),  TEXT("L-Shape"),       2, false,  6.2, 2.5 },
	{ TEXT("Parallel Parking"), TEXT("Parallel Park"), 2, true,  -5.2, 0.0 },
	{ TEXT("Reverse Bay Park"), TEXT("Reverse Bay"),   2, true,  -8.2, 0.0 },
	{ TEXT("S-Curve Slalom"),   TEXT("S-Curve"),       1, false, -7.5, 0.0 },
	{ TEXT("3-Point Turn"),     TEXT("3-Point Turn"),  2, true,  -6.8, 0.0 },
};

static const FLinearColor Yellow(0.98f, 0.8f, 0.08f);
static const FLinearColor Paint(0.93f, 0.93f, 0.92f);
static const FLinearColor ZoneGreen(0.13f, 0.77f, 0.37f);
static const FLinearColor ZoneBlue(0.23f, 0.51f, 0.96f);
static const FLinearColor Asphalt(0.075f, 0.075f, 0.08f);

AM2DrivingTest::AM2DrivingTest()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PostPhysics;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	Passed.Init(false, (int32)EM2TestKind::Count);
}

// ------------------------------------------------------------------------------------------------
// Geometry (ltest.js zones(), slalomCenterX())
// ------------------------------------------------------------------------------------------------

double AM2DrivingTest::SlalomCenterX(double Z)
{
	if (Z >= 9 || Z <= -9) return 0;
	const double S = (Z + 9) / 18;
	return 3.3 * FMath::Sin(S * PI * 2) * FMath::Sin(S * PI);
}

AM2DrivingTest::FZones AM2DrivingTest::Zones() const
{
	FZones Z;
	const FDiff& D = Diff();
	const double TrackW = D.Width;
	const double Hw = TrackW / 2;
	const double Half = CarLn * 0.5 + D.BoxPad;
	const double M = 0.12;
	const bool bReal = DiffSel == EM2TestDiff::Real, bOff = DiffSel == EM2TestDiff::Official;
	Z.Hw = Hw;

	switch (Kind)
	{
	case EM2TestKind::Parallel:
	{
		const double LaneW = FMath::Max(TrackW, 3.6);
		Z.LaneL = -LaneW / 2; Z.LaneR = LaneW / 2;
		Z.BayW = CarWn + (bReal ? 0.95 : bOff ? 1.25 : 1.55);
		Z.BayL = CarLn + (bReal ? 1.65 : bOff ? 2.15 : 2.75);
		Z.ZStart = 11.2; Z.ZTop = -11.2;
		Z.Start = { Z.LaneL + M, 7.4 - Half, Z.LaneR - M, FMath::Min(11.0, 7.4 + Half) };
		Z.Pull = { Z.LaneL + M, FMath::Max(-10.8, -7.2 - Half), Z.LaneR - M, -Z.BayL / 2 - 0.5 };
		Z.Bay = { Z.LaneR + 0.05, -Z.BayL / 2 + 0.08, Z.LaneR + Z.BayW - 0.08, Z.BayL / 2 - 0.08 };
		break;
	}
	case EM2TestKind::Bay:
	{
		const double LaneW = bReal ? 5.2 : bOff ? 5.8 : 6.4;
		Z.LaneL = -LaneW; Z.LaneR = 0;
		Z.BayW = CarWn + (bReal ? 1.05 : bOff ? 1.35 : 1.7);
		Z.BayL = CarLn + (bReal ? 1.15 : bOff ? 1.55 : 2.0);
		Z.ZStart = 11.2; Z.ZTop = -11.2;
		Z.Start = { Z.LaneL + 0.4, 7.4 - Half, Z.LaneR - 0.4, FMath::Min(11.0, 7.4 + Half) };
		Z.Pull = { Z.LaneL + 0.3, FMath::Max(-10.8, -7.4 - Half), Z.LaneR - 0.3, -Z.BayW / 2 - 0.9 };
		Z.Bay = { Z.LaneR + 0.05, -Z.BayW / 2 + 0.08, Z.LaneR + Z.BayL - 0.08, Z.BayW / 2 - 0.08 };
		break;
	}
	case EM2TestKind::Slalom:
	{
		Z.Sw = (TrackW + 0.6) / 2;
		Z.ZStart = 13.0; Z.ZTop = -13.0;
		Z.Start = { -Z.Sw + M, 9.0, Z.Sw - M, 12.8 };
		Z.End = { -Z.Sw + M, -12.8, Z.Sw - M, -8.6 };
		break;
	}
	case EM2TestKind::ThreePoint:
	{
		const double RoadW = bReal ? 7.2 : bOff ? 8.0 : 9.0;
		Z.Rhw = RoadW / 2;
		Z.ZStart = 11.5; Z.ZTop = -10.5;
		Z.Turn = { -Z.Rhw + M, -5.0, Z.Rhw - M, 3.5 };
		Z.End = { -Z.Rhw + M, 5.2, Z.Rhw - M, 11.2 };
		break;
	}
	default:
	{
		// Exact Lahore CTO / DLIMS Punjab L-Shape
		Z.ArmW = D.ArmWidth;
		Z.ZTop = -11.0;
		Z.ZInner = Z.ZTop + Z.ArmW;
		Z.ZStart = 11.0;
		const double ArmLen = 18.5;
		Z.XEnd = LTurnSide * ArmLen;
		const double EndA = LTurnSide * FMath::Max(10.5, ArmLen - 3.3 - Half);
		const double EndB = LTurnSide * FMath::Min(ArmLen - 0.2, ArmLen - 3.3 + Half);
		Z.Start = { -Hw + M, FMath::Max(Z.ZInner + 0.4, 7.4 - Half), Hw - M, FMath::Min(10.75, 7.4 + Half) };
		Z.End = { FMath::Min(EndA, EndB), Z.ZTop + M, FMath::Max(EndA, EndB), Z.ZInner - M };
		break;
	}
	}
	return Z;
}

// ------------------------------------------------------------------------------------------------
// Building
// ------------------------------------------------------------------------------------------------

FVector AM2DrivingTest::ToWorld(double X, double Z, double HeightCm) const
{
	return Origin + FVector(-Z * Fit * 100.0, X * Fit * 100.0, HeightCm);
}

UMaterialInstanceDynamic* AM2DrivingTest::Mat(const FLinearColor& C, float Rough, float Emissive)
{
	const FString Key = FString::Printf(TEXT("%.3f_%.3f_%.3f_%.2f_%.2f"), C.R, C.G, C.B, Rough, Emissive);
	if (TObjectPtr<UMaterialInstanceDynamic>* Found = Mats.Find(Key)) return *Found;
	UMaterialInstanceDynamic* M = AM2Road::MakeColorMaterial(this, C, Rough, 0.f, Emissive);
	Mats.Add(Key, M);
	return M;
}

UStaticMeshComponent* AM2DrivingTest::AddBox(const FVector& WorldCentre, const FVector& SizeCm, float YawDeg, UMaterialInterface* M, bool bCollide, bool bTrack)
{
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->SetStaticMesh(AM2Road::Cube());
	C->SetMaterial(0, M);
	C->SetupAttachment(RootComponent);
	if (bCollide) C->SetCollisionProfileName(UCollisionProfile::BlockAll_ProfileName);
	else C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	C->RegisterComponent();
	C->SetWorldLocationAndRotation(WorldCentre, FRotator(0, YawDeg, 0));
	C->SetWorldScale3D(SizeCm / 100.0);
	if (bTrack) TrackParts.Add(C); else YardParts.Add(C);
	return C;
}

void AM2DrivingTest::BuildYard()
{
	if (bYardBuilt) return;
	bYardBuilt = true;
	// test-space yard: browser game clamps the car to x +-25.5, z +-20.5; walls just outside
	const double HX = 27.0 * Fit * 100.0, HZ = 22.0 * Fit * 100.0;
	// asphalt pad (the car drives on this one), concrete apron, then dry fields to the horizon
	AddBox(Origin + FVector(0, 0, -20), FVector(HZ * 2, HX * 2, 40), 0, Mat(FLinearColor(0.13f, 0.13f, 0.13f), 0.95f), true, false)->SetCastShadow(false);
	// the yard surface: cast concrete slabs with dark joints and slightly different shades, like a real DLIMS yard
	{
		const double Slab = 500.0, Gap = 4.0;
		const int32 NX = FMath::CeilToInt(HX * 2 / Slab), NZ = FMath::CeilToInt(HZ * 2 / Slab);
		FRandomStream Rng(77);
		TArray<UMaterialInstanceDynamic*> Shades;
		for (int32 k = 0; k < 4; ++k)
			Shades.Add(AM2Road::MakeTexturedMaterial(this, TEXT("/Game/M2/Textures/concrete.concrete"), FLinearColor(0.78f, 0.76f, 0.72f) * (0.86f + 0.05f * k), 0.85f));
		for (int32 ix = 0; ix < NX; ++ix)
			for (int32 iz = 0; iz < NZ; ++iz)
			{
				const double SlabY = -HX + (ix + 0.5) * Slab, SlabX = -HZ + (iz + 0.5) * Slab;
				const double SY = FMath::Min(Slab, HX - (SlabY - Slab * 0.5)) - Gap, SX = FMath::Min(Slab, HZ - (SlabX - Slab * 0.5)) - Gap;
				if (SX <= 10 || SY <= 10) continue;
				AddBox(Origin + FVector(SlabX, SlabY, -0.5), FVector(SX, SY, 1.2), 0, Shades[Rng.RandRange(0, 3)], false, false)->SetCastShadow(false);
			}
	}
	AddBox(Origin + FVector(0, 0, -26), FVector(HZ * 2 + 6000, HX * 2 + 6000, 40), 0, Mat(FLinearColor(0.32f, 0.31f, 0.29f), 0.9f), true, false)->SetCastShadow(false);
	AddBox(Origin + FVector(0, 0, -60), FVector(400000, 400000, 100), 0, Mat(FLinearColor(0.2f, 0.19f, 0.09f), 0.95f), true, false)->SetCastShadow(false);
	// plastered yard walls with a brick cap
	UMaterialInterface* Plaster = Mat(FLinearColor(0.72f, 0.68f, 0.58f), 0.9f);
	UMaterialInterface* Brick = Mat(FLinearColor(0.42f, 0.18f, 0.1f), 0.9f);
	const double T = 40, H = 220;
	AddBox(Origin + FVector(HZ + T / 2, 0, H / 2), FVector(T, HX * 2 + T * 2, H), 0, Plaster, true, false);
	AddBox(Origin + FVector(-HZ - T / 2, 0, H / 2), FVector(T, HX * 2 + T * 2, H), 0, Plaster, true, false);
	AddBox(Origin + FVector(0, HX + T / 2, H / 2), FVector(HZ * 2, T, H), 0, Plaster, true, false);
	AddBox(Origin + FVector(0, -HX - T / 2, H / 2), FVector(HZ * 2, T, H), 0, Plaster, true, false);
	AddBox(Origin + FVector(HZ + T / 2, 0, H + 8), FVector(T + 10, HX * 2 + T * 2, 16), 0, Brick, false, false);
	AddBox(Origin + FVector(-HZ - T / 2, 0, H + 8), FVector(T + 10, HX * 2 + T * 2, 16), 0, Brick, false, false);
	AddBox(Origin + FVector(0, HX + T / 2, H + 8), FVector(HZ * 2, T + 10, 16), 0, Brick, false, false);
	AddBox(Origin + FVector(0, -HX - T / 2, H + 8), FVector(HZ * 2, T + 10, 16), 0, Brick, false, false);
	// a few light poles so the yard has some depth cues
	UMaterialInterface* Steel = Mat(FLinearColor(0.5f, 0.52f, 0.54f), 0.4f);
	for (double SX : { -1.0, 1.0 })
		for (double SZ : { -1.0, 1.0 })
			AddBox(Origin + FVector(SZ * (HZ - 150), SX * (HX - 150), 450), FVector(18, 18, 900), 0, Steel, true, false);
}

void AM2DrivingTest::ClearTrack()
{
	for (USceneComponent* C : TrackParts) if (C) C->DestroyComponent();
	TrackParts.Reset();
	for (FM2TestCone& C : Cones)
	{
		for (UStaticMeshComponent* P : C.Parts) if (P) P->DestroyComponent();
		if (C.Body) C.Body->DestroyComponent();
	}
	Cones.Reset();
	MapLines.Reset();
	MapZones.Reset();
}

void AM2DrivingTest::AddLine(double X1, double Z1, double X2, double Z2, const FLinearColor& Color, double WidthM)
{
	const FVector A = ToWorld(X1, Z1), B = ToWorld(X2, Z2);
	const FVector D = B - A;
	const double Len = D.Size2D() + WidthM * 100.0;
	const float Yaw = FMath::RadiansToDegrees(FMath::Atan2(D.Y, D.X));
	UStaticMeshComponent* C = AddBox((A + B) * 0.5 + FVector(0, 0, 1.6), FVector(Len, WidthM * 100.0, 0.8), Yaw, Mat(Color, 0.55f, 0.05f), false, true);
	C->SetCastShadow(false);
	MapLines.Add({ X1, Z1, X2, Z2, Color });
}

void AM2DrivingTest::AddZone(const FTRect& R, const FLinearColor& Color)
{
	// painted box: white outline with a tinted fill, like the real yard markings
	const FVector A = ToWorld(R.X1, R.Z1), B = ToWorld(R.X2, R.Z2);
	const FVector Size(FMath::Abs(B.X - A.X), FMath::Abs(B.Y - A.Y), 0.6);
	UStaticMeshComponent* C = AddBox((A + B) * 0.5 + FVector(0, 0, 0.9), Size, 0, Mat(FMath::Lerp(Asphalt, Color, 0.42f), 0.7f, 0.12f), false, true);
	C->SetCastShadow(false);
	AddLine(R.X1, R.Z1, R.X2, R.Z1, Paint, 0.1);
	AddLine(R.X2, R.Z1, R.X2, R.Z2, Paint, 0.1);
	AddLine(R.X2, R.Z2, R.X1, R.Z2, Paint, 0.1);
	AddLine(R.X1, R.Z2, R.X1, R.Z1, Paint, 0.1);
	MapLines.SetNum(MapLines.Num() - 4);   // the minimap draws the zone itself
	MapZones.Add({ R, Color });
}

void AM2DrivingTest::AddCone(double X, double Z)
{
	for (const FM2TestCone& C : Cones) if (FMath::Abs(C.X - X) < 0.6 && FMath::Abs(C.Z - Z) < 0.6 && M2Hyp(C.X - X, C.Z - Z) < 0.6) return;
	FM2TestCone Cone;
	Cone.X = X; Cone.Z = Z;
	UBoxComponent* Body = NewObject<UBoxComponent>(this);
	Body->SetupAttachment(RootComponent);
	Body->SetBoxExtent(FVector(16, 16, 44));
	Body->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Body->bAlwaysCreatePhysicsState = true;   // so it can be switched to a simulated body the moment it is hit
	Body->SetHiddenInGame(true);
	Body->RegisterComponent();
	Body->SetWorldLocationAndRotation(ToWorld(X, Z, 44.5), FRotator::ZeroRotator);
	Cone.Body = Body;

	auto Part = [&](UStaticMesh* Mesh, const FVector& SizeCm, double BottomCm, UMaterialInterface* M)
	{
		if (!Mesh) return;
		UStaticMeshComponent* P = NewObject<UStaticMeshComponent>(this);
		P->SetStaticMesh(Mesh);
		P->SetMaterial(0, M);
		P->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		P->SetupAttachment(Body);
		P->RegisterComponent();
		const FBox MB = Mesh->GetBoundingBox();
		const FVector MS = MB.GetSize().ComponentMax(FVector(1));
		const FVector Scale = SizeCm / MS;
		P->SetRelativeScale3D(Scale);
		// sit the mesh's bottom at BottomCm above the ground (the body's centre is 44.5 cm up)
		P->SetRelativeLocation(FVector(-MB.GetCenter().X * Scale.X, -MB.GetCenter().Y * Scale.Y, -44.5 + BottomCm - MB.Min.Z * Scale.Z));
		Cone.Parts.Add(P);
	};
	Part(AM2Road::Cone(), FVector(32, 32, 84), 4, Mat(FLinearColor(0.97f, 0.38f, 0.06f), 0.45f));
	Part(AM2Road::Cylinder(), FVector(15, 15, 12), 50, Mat(FLinearColor(0.95f, 0.95f, 0.95f), 0.35f, 0.1f));
	Part(AM2Road::Cube(), FVector(38, 38, 4.5), 0, Mat(FLinearColor(0.03f, 0.03f, 0.035f), 0.8f));
	Cones.Add(Cone);
}

void AM2DrivingTest::AddConeRow(double X1, double Z1, double X2, double Z2, double Step)
{
	const double Dist = M2Hyp(X2 - X1, Z2 - Z1);
	const int32 N = FMath::Max(2, FMath::RoundToInt(Dist / Step));
	for (int32 i = 0; i <= N; ++i)
	{
		const double T = double(i) / N;
		AddCone(X1 + (X2 - X1) * T, Z1 + (Z2 - Z1) * T);
	}
}

void AM2DrivingTest::AddLabel(const FString& Str, double X, double Z, float YawRad, const FColor& Color, float SizeCm)
{
	UTextRenderComponent* T = NewObject<UTextRenderComponent>(this);
	T->SetupAttachment(RootComponent);
	T->SetText(FText::FromString(Str));
	T->SetWorldSize(SizeCm * Fit);
	T->SetTextRenderColor(Color);
	T->SetHorizontalAlignment(EHTA_Center);
	T->SetVerticalAlignment(EVRTA_TextCenter);
	T->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	T->SetCastShadow(false);
	T->RegisterComponent();
	// flat on the ground, text "up" pointing the way the yaw says (yaw 0 = up the track, readable while driving in)
	const FVector Up(FMath::Cos(YawRad), -FMath::Sin(YawRad), 0);
	T->SetWorldLocationAndRotation(ToWorld(X, Z, 2.5), FRotationMatrix::MakeFromXZ(FVector::UpVector, Up).Rotator());
	TrackParts.Add(T);
}

void AM2DrivingTest::PlaceBarriers(double X1, double Z1, double X2, double Z2)
{
	const FVector A = ToWorld(X1, Z1), B = ToWorld(X2, Z2);
	const FVector D = B - A;
	const int32 N = FMath::Max(1, FMath::RoundToInt(M2Hyp(X2 - X1, Z2 - Z1) / 2.6));
	const float Yaw = FMath::RadiansToDegrees(FMath::Atan2(D.Y, D.X));
	for (int32 i = 0; i <= N; ++i)
	{
		const FVector P = FMath::Lerp(A, B, double(i) / N);
		AddBox(P + FVector(0, 0, 40), FVector(210 * Fit, 45, 80), Yaw, Mat(i % 2 ? FLinearColor(0.75f, 0.06f, 0.04f) : FLinearColor(0.85f, 0.85f, 0.82f), 0.7f), true, true);
	}
}

void AM2DrivingTest::BuildTrack()
{
	ClearTrack();
	const FDiff& D = Diff();
	const double TrackW = D.Width;
	const double Step = D.ConeStep;
	const FZones B = Zones();

	switch (Kind)
	{
	case EM2TestKind::Parallel:
	{
		const double L = B.LaneL, R = B.LaneR, BW = B.BayW, BL = B.BayL, ZS = B.ZStart, ZT = B.ZTop;
		AddZone(B.Pull, ZoneBlue);
		AddZone(B.Bay, ZoneGreen);
		AddLine(L, ZS, L, ZT, Yellow); AddLine(L, ZT, R, ZT, Yellow); AddLine(R, ZT, R, -BL / 2, Yellow);
		AddLine(R, -BL / 2, R + BW, -BL / 2, Yellow); AddLine(R + BW, -BL / 2, R + BW, BL / 2, Yellow);
		AddLine(R + BW, BL / 2, R, BL / 2, Yellow); AddLine(R, BL / 2, R, ZS, Yellow);
		AddLine(L, ZS, R, ZS, Paint, 0.14);
		AddLabel(TEXT("START"), (L + R) / 2, ZS + 1.1, 0, FColor(238, 238, 234));
		AddLabel(TEXT("PULL UP"), (L + R) / 2, (B.Pull.Z1 + B.Pull.Z2) / 2, 0, FColor(147, 197, 253));
		AddLabel(TEXT("PARK"), R + BW / 2, 0, 0, FColor(134, 239, 172));
		AddConeRow(L, ZS, L, ZT, Step);
		AddConeRow(L, ZT, R, ZT, FMath::Min(Step, 1.25));
		AddConeRow(R, ZT, R, -BL / 2, Step);
		AddConeRow(R, -BL / 2, R + BW, -BL / 2, FMath::Min(Step, 1.1));
		AddConeRow(R + BW, -BL / 2, R + BW, BL / 2, FMath::Min(Step, 1.25));
		AddConeRow(R + BW, BL / 2, R, BL / 2, FMath::Min(Step, 1.1));
		AddConeRow(R, BL / 2, R, ZS, Step);
		PlaceBarriers(R + BW + 1.6, -BL / 2 - 2, R + BW + 1.6, BL / 2 + 2);
		break;
	}
	case EM2TestKind::Bay:
	{
		const double L = B.LaneL, R = B.LaneR, BW = B.BayW, BL = B.BayL, ZS = B.ZStart, ZT = B.ZTop;
		AddZone(B.Pull, ZoneBlue);
		AddZone(B.Bay, ZoneGreen);
		AddLine(L, ZS, L, ZT, Yellow); AddLine(L, ZT, R, ZT, Yellow); AddLine(R, ZT, R, -BW / 2, Yellow);
		AddLine(R, -BW / 2, R + BL, -BW / 2, Yellow); AddLine(R + BL, -BW / 2, R + BL, BW / 2, Yellow);
		AddLine(R + BL, BW / 2, R, BW / 2, Yellow); AddLine(R, BW / 2, R, ZS, Yellow);
		AddLine(L, ZS, R, ZS, Paint, 0.14);
		AddLabel(TEXT("START"), (L + R) / 2, ZS + 1.1, 0, FColor(238, 238, 234));
		AddLabel(TEXT("SETUP"), (L + R) / 2, (B.Pull.Z1 + B.Pull.Z2) / 2, 0, FColor(147, 197, 253));
		AddLabel(TEXT("BAY"), R + BL / 2, 0, -PI / 2, FColor(134, 239, 172));
		AddConeRow(L, ZS, L, ZT, Step);
		AddConeRow(L, ZT, R, ZT, Step);
		AddConeRow(R, ZT, R, -BW / 2, Step);
		AddConeRow(R, -BW / 2, R + BL, -BW / 2, FMath::Min(Step, 1.2));
		AddConeRow(R + BL, -BW / 2, R + BL, BW / 2, FMath::Min(Step, 1.1));
		AddConeRow(R + BL, BW / 2, R, BW / 2, FMath::Min(Step, 1.2));
		AddConeRow(R, BW / 2, R, ZS, Step);
		PlaceBarriers(R + BL + 1.7, -BW / 2 - 1.5, R + BL + 1.7, BW / 2 + 1.5);
		break;
	}
	case EM2TestKind::Slalom:
	{
		const double Sw = B.Sw, ZS = B.ZStart, ZT = B.ZTop;
		AddZone(B.Start, ZoneGreen);
		AddZone(B.End, ZoneBlue);
		AddLine(-Sw, ZS, Sw, ZS, Paint, 0.14);
		AddLine(-Sw, ZT, Sw, ZT, Yellow);
		AddLabel(TEXT("START"), 0, ZS + 1.1, 0, FColor(238, 238, 234));
		AddLabel(TEXT("FINISH"), 0, (B.End.Z1 + B.End.Z2) / 2, 0, FColor(147, 197, 253));
		const int32 Segs = 36;
		double PLX = 0, PRX = 0, PZ = 0;
		for (int32 i = 0; i <= Segs; ++i)
		{
			const double Z = ZS + (ZT - ZS) * (double(i) / Segs);
			const double Cx = SlalomCenterX(Z);
			if (i > 0) { AddLine(PLX, PZ, Cx - Sw, Z, Yellow); AddLine(PRX, PZ, Cx + Sw, Z, Yellow); }
			PLX = Cx - Sw; PRX = Cx + Sw; PZ = Z;
		}
		const double StepZ = FMath::Min(Step, 1.55);
		const int32 N = FMath::RoundToInt((ZS - ZT) / StepZ);
		for (int32 i = 0; i <= N; ++i)
		{
			const double Z = ZS + (ZT - ZS) * (double(i) / N);
			const double Cx = SlalomCenterX(Z);
			AddCone(Cx - Sw, Z);
			AddCone(Cx + Sw, Z);
		}
		AddConeRow(-Sw, ZT, Sw, ZT, FMath::Min(Step, 1.25));
		break;
	}
	case EM2TestKind::ThreePoint:
	{
		const double Rh = B.Rhw, ZS = B.ZStart, ZT = B.ZTop;
		AddZone(B.Turn, ZoneBlue);
		AddZone(B.End, ZoneGreen);
		AddLine(-Rh, ZS, -Rh, ZT, Yellow); AddLine(Rh, ZS, Rh, ZT, Yellow); AddLine(-Rh, ZT, Rh, ZT, Yellow);
		AddLine(-Rh, ZS, Rh, ZS, Paint, 0.14);
		AddLabel(TEXT("TURN 180"), 0, (B.Turn.Z1 + B.Turn.Z2) / 2, 0, FColor(147, 197, 253));
		AddLabel(TEXT("EXIT"), 0, (B.End.Z1 + B.End.Z2) / 2, PI, FColor(134, 239, 172));
		AddConeRow(-Rh, ZS, -Rh, ZT, Step);
		AddConeRow(Rh, ZS, Rh, ZT, Step);
		AddConeRow(-Rh, ZT, Rh, ZT, Step);
		PlaceBarriers(-Rh - 1.8, ZS, -Rh - 1.8, ZT);
		PlaceBarriers(Rh + 1.8, ZS, Rh + 1.8, ZT);
		break;
	}
	default:
	{
		// Exact Lahore CTO / DLIMS Punjab L-Shape
		const double Hw = TrackW / 2, ZS = 11.0, ZT = B.ZTop, ZI = B.ZInner, XE = B.XEnd;
		AddZone(B.Start, ZoneGreen);
		AddZone(B.End, ZoneBlue);
		const double Side = LTurnSide;
		const double OW = -Side * Hw, IW = Side * Hw;   // outer corner wall on the far side, inner wall on the arm side
		AddLine(OW, ZS, OW, ZT, Yellow);
		AddLine(OW, ZT, XE, ZT, Yellow);
		AddLine(XE, ZT, XE, ZI, Yellow);
		AddLine(IW, ZS, IW, ZI, Yellow);
		AddLine(IW, ZI, XE, ZI, Yellow);
		AddLine(-Hw, ZS, Hw, ZS, Paint, 0.14);
		AddLabel(TEXT("START"), 0, ZS + 1.2, 0, FColor(238, 238, 234));
		AddLabel(TEXT("STOP"), XE - 0.9 * Side, (ZT + ZI) / 2, Side > 0 ? -PI / 2 : PI / 2, FColor(238, 238, 234));
		AddLabel(TEXT("STRAIGHT"), 0, 4.9, 0, FColor(248, 250, 252));
		AddLabel(Side < 0 ? TEXT("<< TURN LEFT") : TEXT("TURN RIGHT >>"), -Side * 0.2, -9.3, 0, FColor(253, 224, 71), 55.f);
		PlaceBarriers(OW - Side * 1.85, ZS, OW - Side * 1.85, ZT - 1.2);
		PlaceBarriers(OW - Side * 1.85, ZT - 1.85, XE + 1.6 * Side, ZT - 1.85);
		PlaceBarriers(XE + 1.85 * Side, ZT, XE + 1.85 * Side, ZI);
		AddConeRow(OW, ZS, OW, ZT, Step);
		AddConeRow(OW, ZT, XE, ZT, Step);
		AddConeRow(XE, ZT, XE, ZI, FMath::Min(Step, 1.25));
		AddConeRow(IW, ZS, IW, ZI, Step);
		AddConeRow(IW, ZI, XE, ZI, Step);
		break;
	}
	}

	// candidates waiting their turn, parked along the side wall
	AddParkedCar(TEXT("mehran_hd"), 3.4f, 21.0, -15.0, 90.f);
	AddParkedCar(TEXT("alto"), 3.5f, 21.0, -10.5, 90.f);
	AddParkedCar(TEXT("corolla_hd"), 4.6f, 21.0, -5.5, 90.f);

	// examiner's booth beside the track
	const FTestDef& TD = Test();
	const double EX = TD.ExaminerX + FMath::Sign(TD.ExaminerX) * 0.6;
	const FVector BP = ToWorld(EX, TD.ExaminerZ);
	AddBox(BP + FVector(0, 0, 120), FVector(140, 140, 240), 0, Mat(FLinearColor(0.85f, 0.82f, 0.72f), 0.85f), true, true);
	AddBox(BP + FVector(0, 0, 250), FVector(180, 180, 20), 0, Mat(FLinearColor(0.05f, 0.3f, 0.12f), 0.6f), false, true);
	AddBox(BP + FVector(0, 0, 150), FVector(150, 100, 60), 0, Mat(FLinearColor(0.15f, 0.2f, 0.25f), 0.1f), false, true);
}

// ------------------------------------------------------------------------------------------------
// Open / close / input
// ------------------------------------------------------------------------------------------------

void AM2DrivingTest::AddParkedCar(const TCHAR* Key, float LengthM, double X, double Z, float YawDeg)
{
	UStaticMesh* Mesh = M2Load<UStaticMesh>(*FString::Printf(TEXT("/Game/M2/Models/web/%s/%s.%s"), Key, Key, Key));
	if (!Mesh) return;
	USceneComponent* Holder = NewObject<USceneComponent>(this);
	Holder->SetupAttachment(RootComponent);
	Holder->RegisterComponent();
	Holder->SetWorldLocationAndRotation(ToWorld(X, Z, 0), FRotator(0, YawDeg, 0));
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->bDisallowNanite = true;
	C->SetStaticMesh(Mesh);
	C->SetupAttachment(Holder);
	C->SetCollisionProfileName(UCollisionProfile::BlockAll_ProfileName);
	C->RegisterComponent();
	AM2Road::FitToLength(C, Mesh->GetBoundingBox(), LengthM, 180.f);
	TrackParts.Add(Holder);
	TrackParts.Add(C);
}

// An automatic car creeps at idle (about 5 km/h) with no pedal pressed, and the yard is a walking-pace place:
// past ~22 km/h the throttle is cut. Pedal input from the pawn always wins over the creep.
void AM2DrivingTest::UpdateCreep(UChaosWheeledVehicleMovementComponent* M)
{
	if (!M) return;
	const float Kmh = FMath::Abs(M->GetForwardSpeed()) * 0.036f;
	const float Thr = M->GetThrottleInput(), Brk = M->GetBrakeInput();
	const bool bMine = FMath::IsNearlyEqual(Thr, CreepSet, 0.001f) && CreepSet > 0.f;
	const bool bPedal = (Thr > 0.001f && !bMine) || Brk > 0.001f || M->GetHandbrakeInput();
	if (!bPedal && M->GetCurrentGear() > 0)
	{
		CreepSet = Kmh < 5.f ? 0.16f : 0.f;
		M->SetThrottleInput(CreepSet);
	}
	else if (bMine) { CreepSet = 0.f; }
	if (Kmh > 22.f && Thr > 0.f) M->SetThrottleInput(0.f);
}

void AM2DrivingTest::MeasureCar()
{
	AWheeledVehiclePawn* P = Director ? Director->GetPlayerCar() : nullptr;
	if (!P || !P->GetMesh()) return;
	const FBox B = P->GetMesh()->CalcBounds(FTransform::Identity).GetBox();
	if (!B.IsValid) return;
	const FVector S = B.GetSize();
	CarL = FMath::Clamp(S.X / 100.0, 3.4, 5.4);
	CarW = FMath::Clamp(S.Y / 100.0, 1.5, 2.3);
	LocalCentre = FVector(B.GetCenter().X, B.GetCenter().Y, 0);
}

void AM2DrivingTest::Open(AM2Director* InDirector)
{
	Director = InDirector;
	if (!Director || !Director->GetPlayerCar()) return;
	if (!bYardBuilt)
	{
		MeasureCar();
		Fit = FMath::Clamp(FMath::Max(CarL / 3.4, CarW / 1.55), 1.0, 1.45);
		// a flat spot 2.5 km off the motorway's start, past the fields the road streams in
		const FM2RoadData& R = FM2RoadData::Get();
		Origin = R.Point(FM2RoadData::KmToS(0.7), 2500.0, 0.0);
		BuildYard();
	}
	CarLn = CarL / Fit;
	CarWn = CarW / Fit;
	BindTestKeys();
	if (APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0)) EnableInput(PC);
	Phase = EM2TestPhase::Picker;
	Director->TestCamLift = CamLevel == 0 ? 0.f : CamLevel == 1 ? 450.f : 1500.f;
	BuildTrack();
	ResetCarPose();
	PlaySnd(TEXT("beep"), 0.5f, 1.3f);
}

void AM2DrivingTest::Close()
{
	ClearTrack();
	Phase = EM2TestPhase::Off;
	if (APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0)) DisableInput(PC);
	if (Director) Director->SetTestMode(false);
}

void AM2DrivingTest::BindTestKeys()
{
	if (bInputBound) return;
	APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0);
	if (!PC) return;
	EnableInput(PC);
	if (!InputComponent) return;
	bInputBound = true;
	auto Bind = [this](const FKey& Key, void (AM2DrivingTest::*Fn)(), bool bConsume)
	{
		FInputKeyBinding& B = InputComponent->BindKey(Key, IE_Pressed, this, Fn);
		B.bConsumeInput = bConsume;
	};
	// consumed: keys the director would otherwise act on (Enter starts a race, Esc pauses, 1-4 pick routes, N nitro)
	Bind(EKeys::Enter, &AM2DrivingTest::OnEnterKey, true);
	Bind(EKeys::Gamepad_Special_Right, &AM2DrivingTest::OnEnterKey, true);
	Bind(EKeys::Escape, &AM2DrivingTest::OnEscKey, true);
	Bind(EKeys::Gamepad_Special_Left, &AM2DrivingTest::OnEscKey, true);
	Bind(EKeys::R, &AM2DrivingTest::OnRetryKey, true);
	Bind(EKeys::N, &AM2DrivingTest::OnNextKey, true);
	Bind(EKeys::Z, &AM2DrivingTest::OnCamKey, true);
	Bind(EKeys::One, &AM2DrivingTest::OnNum1, true);
	Bind(EKeys::Two, &AM2DrivingTest::OnNum2, true);
	Bind(EKeys::Three, &AM2DrivingTest::OnNum3, true);
	Bind(EKeys::Four, &AM2DrivingTest::OnNum4, true);
	Bind(EKeys::Five, &AM2DrivingTest::OnNum5, true);
	// not consumed: the arrows also drive the car
	Bind(EKeys::Up, &AM2DrivingTest::OnUpKey, false);
	Bind(EKeys::Down, &AM2DrivingTest::OnDownKey, false);
	Bind(EKeys::Left, &AM2DrivingTest::OnLeftKey, false);
	Bind(EKeys::Right, &AM2DrivingTest::OnRightKey, false);
	Bind(EKeys::Gamepad_DPad_Up, &AM2DrivingTest::OnUpKey, false);
	Bind(EKeys::Gamepad_DPad_Down, &AM2DrivingTest::OnDownKey, false);
	Bind(EKeys::Gamepad_DPad_Left, &AM2DrivingTest::OnLeftKey, false);
	Bind(EKeys::Gamepad_DPad_Right, &AM2DrivingTest::OnRightKey, false);
}

void AM2DrivingTest::PickTest(int32 I)
{
	if (Phase != EM2TestPhase::Picker) return;
	Kind = (EM2TestKind)FMath::Clamp(I, 0, (int32)EM2TestKind::Count - 1);
	BuildTrack();
	ResetCarPose();
	PlaySnd(TEXT("beep"), 0.25f, 1.4f);
}

void AM2DrivingTest::OnEnterKey()
{
	if (Phase == EM2TestPhase::Picker) StartTest();
	else if (Phase == EM2TestPhase::Result && ResultTimer <= 0) StartTest();
}

void AM2DrivingTest::OnEscKey()
{
	if (Phase == EM2TestPhase::Picker) { Close(); return; }
	if (Phase == EM2TestPhase::Running || Phase == EM2TestPhase::Result)
	{
		Phase = EM2TestPhase::Picker;
		BuildTrack();
		ResetCarPose();
	}
}

void AM2DrivingTest::OnUpKey()    { if (Phase == EM2TestPhase::Picker) PickTest(((int32)Kind + (int32)EM2TestKind::Count - 1) % (int32)EM2TestKind::Count); }
void AM2DrivingTest::OnDownKey()  { if (Phase == EM2TestPhase::Picker) PickTest(((int32)Kind + 1) % (int32)EM2TestKind::Count); }
void AM2DrivingTest::OnLeftKey()
{
	if (Phase != EM2TestPhase::Picker) return;
	DiffSel = (EM2TestDiff)(((int32)DiffSel + (int32)EM2TestDiff::Count - 1) % (int32)EM2TestDiff::Count);
	PickTest((int32)Kind);
}
void AM2DrivingTest::OnRightKey()
{
	if (Phase != EM2TestPhase::Picker) return;
	DiffSel = (EM2TestDiff)(((int32)DiffSel + 1) % (int32)EM2TestDiff::Count);
	PickTest((int32)Kind);
}
void AM2DrivingTest::OnRetryKey() { if (Phase == EM2TestPhase::Running || (Phase == EM2TestPhase::Result && ResultTimer <= 0)) StartTest(); }
void AM2DrivingTest::OnNextKey()
{
	if (Phase != EM2TestPhase::Result || ResultTimer > 0) return;
	Kind = (EM2TestKind)(((int32)Kind + 1) % (int32)EM2TestKind::Count);
	StartTest();
}
void AM2DrivingTest::OnCamKey()
{
	if (Phase == EM2TestPhase::Off || !Director) return;
	CamLevel = (CamLevel + 1) % 3;
	Director->TestCamLift = CamLevel == 0 ? 0.f : CamLevel == 1 ? 450.f : 1500.f;
	Toast(CamLevel == 0 ? TEXT("Camera: low chase") : CamLevel == 1 ? TEXT("Camera: high chase") : TEXT("Camera: overhead"), true);
}

// ------------------------------------------------------------------------------------------------
// Test flow
// ------------------------------------------------------------------------------------------------

void AM2DrivingTest::ResetCarPose()
{
	AWheeledVehiclePawn* P = Director ? Director->GetPlayerCar() : nullptr;
	if (!P) return;
	const FZones B = Zones();
	double X = 0, Z = 7.4;
	if (Kind == EM2TestKind::Bay) X = (B.LaneL + B.LaneR) / 2;
	else if (Kind == EM2TestKind::Slalom) Z = 10.8;
	const FVector Loc = ToWorld(X, Z, 80) - LocalCentre;   // car faces +X (= -z, up the track)
	P->GetMesh()->SetPhysicsLinearVelocity(FVector::ZeroVector);
	P->GetMesh()->SetPhysicsAngularVelocityInDegrees(FVector::ZeroVector);
	P->SetActorTransform(FTransform(FRotator::ZeroRotator, Loc), false, nullptr, ETeleportType::TeleportPhysics);
	if (UChaosWheeledVehicleMovementComponent* M = Director->GetPlayerMove())
	{
		M->SetThrottleInput(0.f);
		M->SetBrakeInput(0.f);
		M->SetParked(true);
	}
	ReadCar();
}

void AM2DrivingTest::StartTest()
{
	BuildTrack();
	ResetCarPose();
	Elapsed = 0; ConesHit = 0; Stage = 1; RevCorrections = 0; bRevCorrecting = false;
	bFinished = false; bPassed = false; PendingFail = 0; PendingReason.Reset();
	StillTime = 0; bMoved = false; bTimeWarned = false; NudgeCooldown = 0; ResultTimer = 0;
	ToastTimer = 0; Banner = 0; StartGrace = 0.6f; RevBeep = 0;
	Phase = EM2TestPhase::Running;
	if (UChaosWheeledVehicleMovementComponent* M = Director ? Director->GetPlayerMove() : nullptr) M->SetParked(false);
	ExaminerSays(StartPrompt());
	PlaySnd(TEXT("beep"), 0.6f, 1.2f);
}

FString AM2DrivingTest::StartPrompt() const
{
	const FDiff& D = Diff();
	const FString T0 = D.Time >= 120 ? TEXT("2 minutes") : FString::Printf(TEXT("%d seconds"), FMath::RoundToInt(D.Time));
	switch (Kind)
	{
	case EM2TestKind::Parallel:   return FString::Printf(TEXT("Parallel Parking: drive forward into the blue PULL UP zone past the bay, then reverse into the green bay. (%s)"), *T0);
	case EM2TestKind::Bay:        return FString::Printf(TEXT("Reverse Bay Park: drive past the bay into the blue SETUP zone, then reverse 90 degrees into the green bay. (%s)"), *T0);
	case EM2TestKind::Slalom:     return FString::Printf(TEXT("S-Curve Slalom: weave smoothly through the S-bend and stop with the whole car inside the blue FINISH box. (%s)"), *T0);
	case EM2TestKind::ThreePoint: return FString::Printf(TEXT("3-Point Turn: drive into the blue TURN zone, turn 180 degrees using forward & reverse, then stop in the green EXIT box. (%s)"), *T0);
	default:                      return FString::Printf(TEXT("Go straight up the entry lane, then turn %s at the corner and stop with the whole car in the box. (%s)"), LTurnSide < 0 ? TEXT("left") : TEXT("right"), *T0);
	}
}

void AM2DrivingTest::ReachEndBox()
{
	Stage = 2;
	StillTime = 0;
	bMoved = false;
	Banner = 1;
	PlaySnd(TEXT("beep"), 0.6f, 1.5f);
	switch (Kind)
	{
	case EM2TestKind::Parallel:
		ExaminerSays(TEXT("Good. Reverse and parallel park cleanly inside the green bay on your right. Forward/reverse adjustments allowed."));
		Toast(TEXT("Now REVERSE into the parallel bay!"), true);
		break;
	case EM2TestKind::Bay:
		ExaminerSays(TEXT("Good. Reverse and back 90 degrees into the green parking bay on your right. Forward/reverse adjustments allowed."));
		Toast(TEXT("Now REVERSE 90 degrees into the bay!"), true);
		break;
	case EM2TestKind::ThreePoint:
		ExaminerSays(TEXT("Good! Now turn 180 degrees using forward & reverse and stop inside the green EXIT box facing the opposite way."));
		Toast(TEXT("Turn 180 and stop inside the green EXIT box!"), true);
		break;
	default:
		ExaminerSays(TEXT("Good. Now reverse and bring the whole car back into the green start box."));
		Toast(TEXT("Now REVERSE (hold S). Watch the cones in the mirror."), true);
		break;
	}
}

void AM2DrivingTest::FinishTest(bool bPass, const FString& Reason)
{
	if (bFinished) return;
	bFinished = true;
	bPassed = bPass;
	ResultReason = Reason;
	Phase = EM2TestPhase::Result;
	ResultTimer = 1.6f;
	if (UChaosWheeledVehicleMovementComponent* M = Director ? Director->GetPlayerMove() : nullptr) M->SetParked(true);
	if (bPass)
	{
		Passed[(int32)Kind] = true;
		Banner = 0;
		ExaminerSays(TEXT("Passed! Well driven."));
		PlaySnd(TEXT("beep"), 0.7f, 1.6f);
		PlaySnd(TEXT("beep"), 0.5f, 2.0f);
	}
	else
	{
		Banner = 2;
		ExaminerSays(Reason);
		PlaySnd(TEXT("beep"), 0.8f, 0.55f);
	}
}

void AM2DrivingTest::Toast(const FString& Msg, bool bGood)
{
	ToastText = Msg;
	bToastGood = bGood;
	ToastTimer = 2.5f;
}

void AM2DrivingTest::ExaminerSays(const FString& Msg) { Examiner = FString(TEXT("Examiner: ")) + Msg; }

FString AM2DrivingTest::TimeText(float T) const
{
	const int32 M = FMath::FloorToInt(T / 60.f);
	return FString::Printf(TEXT("%d:%04.1f"), M, T - M * 60.f);
}

void AM2DrivingTest::PlaySnd(const TCHAR* Name, float Volume, float Pitch)
{
	if (USoundBase* S = M2Load<USoundBase>(*FString::Printf(TEXT("/Game/M2/Audio/%s.%s"), Name, Name)))
		UGameplayStatics::PlaySound2D(this, S, Volume, Pitch);
}

void AM2DrivingTest::ReadCar()
{
	AWheeledVehiclePawn* P = Director ? Director->GetPlayerCar() : nullptr;
	if (!P) return;
	const FTransform T = P->GetActorTransform();
	const FVector L = (T.TransformPosition(LocalCentre) - Origin) / (100.0 * Fit);
	CX = L.Y; CZ = -L.X;
	FVector F = T.GetUnitAxis(EAxis::X); F.Z = 0; F = F.GetSafeNormal(UE_SMALL_NUMBER, FVector::ForwardVector);
	FVector R = T.GetUnitAxis(EAxis::Y); R.Z = 0; R = R.GetSafeNormal(UE_SMALL_NUMBER, FVector::RightVector);
	FX = F.Y; FZ = -F.X;
	RX = R.Y; RZ = -R.X;
	UChaosWheeledVehicleMovementComponent* M = Director->GetPlayerMove();
	Speed = M ? M->GetForwardSpeed() / 100.f : 0.f;
}

// ------------------------------------------------------------------------------------------------
// Rules (ltest.js stepPhysics() rule section, carInLane(), carInside(), nudgeIfPartial())
// ------------------------------------------------------------------------------------------------

bool AM2DrivingTest::CarInside(const FTRect& R) const
{
	const double MinX = FMath::Min(R.X1, R.X2), MaxX = FMath::Max(R.X1, R.X2);
	const double MinZ = FMath::Min(R.Z1, R.Z2), MaxZ = FMath::Max(R.Z1, R.Z2);
	const double Hw = CarWn * 0.5, Hl = CarLn * 0.5;
	for (int32 Sx : { -1, 1 })
		for (int32 Sz : { -1, 1 })
		{
			const double X = CX + RX * Sx * Hw + FX * Sz * Hl;
			const double Z = CZ + RZ * Sx * Hw + FZ * Sz * Hl;
			if (X < MinX || X > MaxX || Z < MinZ || Z > MaxZ) return false;
		}
	return true;
}

bool AM2DrivingTest::NudgeIfPartial(const FTRect& R, const TCHAR* Label)
{
	if (CarInside(R)) return true;
	const bool bCentreIn = CX > FMath::Min(R.X1, R.X2) && CX < FMath::Max(R.X1, R.X2) && CZ > FMath::Min(R.Z1, R.Z2) && CZ < FMath::Max(R.Z1, R.Z2);
	if (bCentreIn && Elapsed > NudgeCooldown)
	{
		NudgeCooldown = Elapsed + 2.5f;
		Toast(FString::Printf(TEXT("Almost - the WHOLE car must be inside the %s box"), Label));
	}
	return false;
}

bool AM2DrivingTest::CarInLane(const FZones& B) const
{
	// every wheel must stay inside the yellow boundary lines
	const bool bTight = DiffSel == EM2TestDiff::Real;
	const double Ww = CarWn * (bTight ? 0.47 : 0.43), Wl = CarLn * (bTight ? 0.44 : 0.36);
	for (int32 Sx : { -1, 1 })
		for (int32 Sz : { -1, 1 })
		{
			const double X = CX + RX * Sx * Ww + FX * Sz * Wl;
			const double Z = CZ + RZ * Sx * Ww + FZ * Sz * Wl;
			switch (Kind)
			{
			case EM2TestKind::Parallel:
			{
				const bool bLane = X >= B.LaneL && X <= B.LaneR && Z >= B.ZTop && Z <= B.ZStart;
				const bool bBay = X >= B.LaneR && X <= B.LaneR + B.BayW && Z >= -B.BayL / 2 && Z <= B.BayL / 2;
				if (!bLane && !bBay) return false;
				break;
			}
			case EM2TestKind::Bay:
			{
				const bool bLane = X >= B.LaneL && X <= B.LaneR && Z >= B.ZTop && Z <= B.ZStart;
				const bool bBay = X >= B.LaneR && X <= B.LaneR + B.BayL && Z >= -B.BayW / 2 && Z <= B.BayW / 2;
				if (!bLane && !bBay) return false;
				break;
			}
			case EM2TestKind::Slalom:
			{
				if (Z < B.ZTop || Z > B.ZStart) return false;
				const double Cx = SlalomCenterX(Z);
				if (X < Cx - B.Sw || X > Cx + B.Sw) return false;
				break;
			}
			case EM2TestKind::ThreePoint:
				if (X < -B.Rhw || X > B.Rhw || Z < B.ZTop || Z > B.ZStart) return false;
				break;
			default:
			{
				const double Hw = Diff().Width / 2;
				const bool bLeg = X >= -Hw && X <= Hw && Z >= B.ZTop && Z <= 11.0;
				const bool bArm = X >= FMath::Min(-Hw, B.XEnd) && X <= FMath::Max(Hw, B.XEnd) && Z >= B.ZTop && Z <= B.ZInner;
				if (!bLeg && !bArm) return false;
				break;
			}
			}
		}
	return true;
}

void AM2DrivingTest::KnockCone(FM2TestCone& C, double NX, double NZ)
{
	C.bHit = true;
	UBoxComponent* Body = C.Body;
	if (!Body) return;
	// the cone becomes a real physics body: it slides and tips over on the pad (and bumps other cones)
	Body->SetCollisionObjectType(ECC_PhysicsBody);
	Body->SetCollisionResponseToAllChannels(ECR_Ignore);
	Body->SetCollisionResponseToChannel(ECC_WorldStatic, ECR_Block);
	Body->SetCollisionResponseToChannel(ECC_WorldDynamic, ECR_Block);
	Body->SetCollisionResponseToChannel(ECC_PhysicsBody, ECR_Block);
	Body->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
	Body->SetMassOverrideInKg(NAME_None, 3.f, true);
	Body->SetLinearDamping(0.6f);
	Body->SetAngularDamping(0.8f);
	Body->DetachFromComponent(FDetachmentTransformRules::KeepWorldTransform);
	Body->SetSimulatePhysics(true);
	const FVector Push = FVector(-NZ, NX, 0).GetSafeNormal();
	const float PushV = (FMath::Abs(Speed) + 1.4f) * 100.f;
	Body->SetPhysicsLinearVelocity(Push * PushV + FVector(0, 0, 60));
	Body->SetPhysicsAngularVelocityInDegrees(FVector::CrossProduct(FVector::UpVector, Push) * 420.f);
	// glowing red so you clearly see which cone was struck
	if (C.Parts.Num() > 0 && C.Parts[0]) C.Parts[0]->SetMaterial(0, Mat(FLinearColor(1.f, 0.05f, 0.05f), 0.4f, 1.5f));
}

void AM2DrivingTest::UpdateCones(float Dt)
{
	// rounded car body (real bumper corners) vs the cone base: a cone falls only when its base actually overlaps
	const double HalfW = CarWn * 0.47, HalfL = CarLn * 0.48;
	const double Corner = FMath::Min3(0.38, HalfW * 0.42, HalfL * 0.28);
	const double ConeRn = ConeR / Fit;
	for (FM2TestCone& C : Cones)
	{
		if (C.bHit) continue;
		const double Dx = C.X - CX, Dz = C.Z - CZ;
		const double Lx = Dx * RX + Dz * RZ;
		const double Lz = Dx * FX + Dz * FZ;
		const double Ix = FMath::Clamp(Lx, -(HalfW - Corner), HalfW - Corner);
		const double Iz = FMath::Clamp(Lz, -(HalfL - Corner), HalfL - Corner);
		const double PenX = Lx - Ix, PenZ = Lz - Iz;
		const double Dist = M2Hyp(PenX, PenZ);
		const double Touch = Corner + ConeRn;
		// grazing contact only counts while the car is moving; a deep overlap always counts
		const bool bDeep = Dist < Touch - 0.08;
		const bool bGraze = Dist < Touch - 0.03 && FMath::Abs(Speed) > 0.35f;
		if (!bDeep && !bGraze) continue;
		double Nx = PenX, Nz = PenZ;
		if (Dist < 1e-4) { Nx = Lx != 0 ? Lx : 0.01; Nz = Lz; }
		const double NLen = FMath::Max(1e-6, M2Hyp(Nx, Nz));
		const double Wx = (Nx / NLen) * RX + (Nz / NLen) * FX;
		const double Wz = (Nx / NLen) * RZ + (Nz / NLen) * FZ;
		KnockCone(C, Wx, Wz);
		++ConesHit;
		PlaySnd(TEXT("thud"), 0.8f, 1.3f);
		Toast(TEXT("CONE HIT - test failed"));
		Banner = 2;
		if (PendingFail <= 0)
		{
			// short pause so the cone is seen falling, then the fail card
			PendingFail = 0.95f;
			PendingReason = TEXT("Disqualified. In the traffic police test, touching even one cone is a fail.");
		}
	}
}

void AM2DrivingTest::StepRules(float Dt)
{
	UpdateCones(Dt);
	if (PendingFail > 0)
	{
		PendingFail -= Dt;
		if (PendingFail <= 0) { FinishTest(false, PendingReason); return; }
	}
	// a cone already touched can never become a pass, even during the short fail pause
	if (ConesHit > 0 || PendingFail > 0) return;

	const FDiff& D = Diff();
	if (Elapsed > D.Time)
	{
		const FString Limit = D.Time >= 120 ? TEXT("2 minutes") : FString::Printf(TEXT("%d seconds"), FMath::RoundToInt(D.Time));
		FinishTest(false, FString::Printf(TEXT("Failed. Time is up. This test must be finished within %s."), *Limit));
		return;
	}
	if (!bTimeWarned && Elapsed > D.Time - (D.Time > 60 ? 30 : 20))
	{
		bTimeWarned = true;
		Toast(D.Time > 60 ? TEXT("30 seconds left") : TEXT("20 seconds left"));
		PlaySnd(TEXT("beep"), 0.6f, 0.9f);
	}
	if (StartGrace > 0) { StartGrace -= Dt; return; }   // let the car settle after being placed

	const FZones B = Zones();
	if (!CarInLane(B))
	{
		FinishTest(false, TEXT("Failed. A wheel went over the yellow boundary line."));
		return;
	}
	const float BackLimit = 0.3f;
	if (!Test().bAllowAdjust)
	{
		if (Stage == 1 && Speed < -BackLimit)
		{
			FinishTest(false, TEXT("Failed. No reversing to correct during the forward drive."));
			return;
		}
		if (Stage == 2 && Speed > BackLimit)
		{
			if (!bRevCorrecting)
			{
				++RevCorrections;
				bRevCorrecting = true;
				if (RevCorrections == 1) Toast(TEXT("1/1 forward correction used (Lahore Traffic Police rule) - now reverse!"), true);
				else { FinishTest(false, TEXT("Failed. Only 1 forward correction is allowed during the reverse.")); return; }
			}
		}
		else if (Stage == 2 && Speed < -0.2f)
		{
			bRevCorrecting = false;
		}
	}
	if (FMath::Abs(Speed) > 0.3f)
	{
		bMoved = true;
		StillTime = 0;
	}
	else if (bMoved)
	{
		StillTime += Dt;
		const float MaxStill = Test().bAllowAdjust ? FMath::Max(D.Hesitate, 14.f) : D.Hesitate;
		if (StillTime > MaxStill)
		{
			FinishTest(false, MaxStill <= 4 ? TEXT("Failed. You stopped on the track. In the real exam you must keep moving.")
			                                : TEXT("Failed. You stopped too long on the track."));
			return;
		}
	}

	// stage boxes: the whole car (all four corners) must be stopped inside the paint
	const bool bStopped = FMath::Abs(Speed) < 0.25f;
	const FString T = TimeText(Elapsed);
	switch (Kind)
	{
	case EM2TestKind::Parallel:
		if (Stage == 1) { if (bStopped && NudgeIfPartial(B.Pull, TEXT("PULL UP"))) ReachEndBox(); }
		else if (bStopped && NudgeIfPartial(B.Bay, TEXT("PARKING BAY")))
			FinishTest(true, FString::Printf(TEXT("Parallel Parking passed in %s. Cleanly parked inside the bay!"), *T));
		break;
	case EM2TestKind::Bay:
		if (Stage == 1) { if (bStopped && NudgeIfPartial(B.Pull, TEXT("SETUP"))) ReachEndBox(); }
		else if (bStopped && NudgeIfPartial(B.Bay, TEXT("PARKING BAY")))
			FinishTest(true, FString::Printf(TEXT("Reverse Bay Parking passed in %s. Perfectly lined up!"), *T));
		break;
	case EM2TestKind::Slalom:
		if (bStopped && NudgeIfPartial(B.End, TEXT("FINISH")))
			FinishTest(true, FString::Printf(TEXT("S-Curve Slalom passed in %s. Zero cones touched!"), *T));
		break;
	case EM2TestKind::ThreePoint:
		if (Stage == 1) { if (CarInside(B.Turn)) ReachEndBox(); }
		else
		{
			const bool bFacingBack = FZ > 0.72;   // forward points +z: turned round
			if (bStopped && NudgeIfPartial(B.End, TEXT("EXIT")))
			{
				if (bFacingBack) FinishTest(true, FString::Printf(TEXT("3-Point Turn passed in %s. Clean 180 degree turnaround!"), *T));
				else if (Elapsed > NudgeCooldown)
				{
					NudgeCooldown = Elapsed + 2.5f;
					Toast(TEXT("You must be facing the OPPOSITE direction (180 turn) to finish!"));
				}
			}
		}
		break;
	default:
		if (Stage == 1) { if (bStopped && NudgeIfPartial(B.End, TEXT("END"))) ReachEndBox(); }
		else if (bStopped && NudgeIfPartial(B.Start, TEXT("START")))
			FinishTest(true, FString::Printf(TEXT("L-Shape Test passed in %s. No cones touched."), *T));
		break;
	}
}

void AM2DrivingTest::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (Phase == EM2TestPhase::Off || !Director) return;
	const float Dt = FMath::Min(DeltaSeconds, 0.05f);
	UChaosWheeledVehicleMovementComponent* M = Director->GetPlayerMove();
	ReadCar();
	ToastTimer = FMath::Max(0.f, ToastTimer - Dt);

	switch (Phase)
	{
	case EM2TestPhase::Picker:
		if (M) M->SetParked(true);
		break;
	case EM2TestPhase::Running:
		if (!bFinished)
		{
			Elapsed += Dt;
			StepRules(Dt);
			UpdateCreep(M);
		}
		// reversing alarm
		if (M && M->GetCurrentGear() < 0 && Phase == EM2TestPhase::Running)
		{
			RevBeep -= Dt;
			if (RevBeep <= 0) { PlaySnd(TEXT("beep"), 0.12f, 1.9f); RevBeep = 0.65f; }
		}
		else RevBeep = 0;
		break;
	case EM2TestPhase::Result:
		ResultTimer = FMath::Max(0.f, ResultTimer - Dt);
		if (M) M->SetParked(true);
		break;
	default: break;
	}
}

// ------------------------------------------------------------------------------------------------
// HUD
// ------------------------------------------------------------------------------------------------

void AM2DrivingTest::Text(const FString& S, float X, float Y, const FLinearColor& C, float Scale, bool bCenter, bool bBig)
{
	UFont* Font = bBig ? GEngine->GetLargeFont() : GEngine->GetMediumFont();
	FCanvasTextItem Item(FVector2D(X, Y), FText::FromString(S), Font, C);
	Item.Scale = FVector2D(Scale * U, Scale * U);
	Item.bCentreX = bCenter;
	Item.EnableShadow(FLinearColor(0, 0, 0, 0.8f), FVector2D(2, 2));
	Canvas->DrawItem(Item);
}

void AM2DrivingTest::Panel(float X, float Y, float W, float H, const FLinearColor& C)
{
	FCanvasTileItem T(FVector2D(X, Y), FVector2D(W, H), C);
	T.BlendMode = SE_BLEND_Translucent;
	Canvas->DrawItem(T);
}

void AM2DrivingTest::DrawHUD(AHUD* Hud, UCanvas* InCanvas)
{
	if (!InCanvas || !Hud) return;
	Canvas = InCanvas;
	HudRef = Hud;
	U = Canvas->ClipY / 1080.f;
	Clock += GetWorld()->GetDeltaSeconds();
	switch (Phase)
	{
	case EM2TestPhase::Picker: DrawPicker(); break;
	case EM2TestPhase::Running: DrawRunning(); break;
	case EM2TestPhase::Result: DrawRunning(); if (ResultTimer <= 0) DrawResult(); break;
	default: break;
	}
	Canvas = nullptr;
	HudRef = nullptr;
}

void AM2DrivingTest::DrawPicker()
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	Panel(0, 0, W, H, FLinearColor(0, 0, 0, 0.35f));
	Text(TEXT("DLIMS DRIVING TEST YARD"), W * 0.5f, H * 0.08f, FLinearColor(1, 0.8f, 0.15f), 2.6f, true, true);
	Text(TEXT("Punjab traffic police practical test  -  touch a cone or a yellow line and you fail"), W * 0.5f, H * 0.08f + 80 * U, FLinearColor(0.9f, 0.9f, 0.9f), 1.2f, true);

	float Y = H * 0.25f;
	for (int32 i = 0; i < (int32)EM2TestKind::Count; ++i)
	{
		const bool bSel = i == (int32)Kind;
		if (bSel) Panel(W * 0.5f - 360 * U, Y - 6 * U, 720 * U, 46 * U, FLinearColor(0.9f, 0.6f, 0.05f, 0.35f));
		const FString Line = FString::Printf(TEXT("%d   %s%s"), i + 1, Tests[i].Name, Passed[i] ? TEXT("   [PASSED]") : TEXT(""));
		Text(Line, W * 0.5f, Y, bSel ? FLinearColor(1, 0.9f, 0.4f) : FLinearColor::White, 1.45f, true);
		Y += 52 * U;
	}
	const FDiff& D = Diff();
	Y += 14 * U;
	Text(FString::Printf(TEXT("<  Difficulty: %s - %s  >"), D.Name, D.Label), W * 0.5f, Y, FLinearColor(0.7f, 0.9f, 1), 1.4f, true);
	Y += 40 * U;
	Text(FString::Printf(TEXT("Lane %.2f m   |   time limit %d s   |   longest stop %d s%s"), D.Width, FMath::RoundToInt(D.Time), FMath::RoundToInt(Test().bAllowAdjust ? FMath::Max(D.Hesitate, 14.f) : D.Hesitate),
		Test().bAllowAdjust ? TEXT("   |   D/R adjustments allowed") : TEXT("   |   no reversing on the way in, 1 forward correction on the way back")),
		W * 0.5f, Y, FLinearColor(0.8f, 0.85f, 0.9f), 1.05f, true);
	Y += 46 * U;
	Text(StartPrompt(), W * 0.5f, Y, FLinearColor(0.95f, 0.95f, 0.8f), 1.05f, true);
	Y += 60 * U;
	const float Pulse = 0.6f + 0.4f * FMath::Sin(Clock * 4.f);
	Text(TEXT("Press ENTER to start the test"), W * 0.5f, Y, FLinearColor(1, 1, 1, Pulse), 1.9f, true, true);
	if (Fit > 1.01)
		Text(FString::Printf(TEXT("Yard scaled x%.2f to fit this %.1f m x %.1f m car (the browser game's lanes are sized for a 3.4 m Mehran)"), Fit, CarL, CarW),
			W * 0.5f, H - 130 * U, FLinearColor(0.7f, 0.7f, 0.7f), 0.95f, true);
	Text(TEXT("Up/Down or 1-5: test    Left/Right: difficulty    Enter: start    Esc: back to the motorway"), W * 0.5f, H - 95 * U, FLinearColor(0.85f, 0.85f, 0.85f), 1.0f, true);
	Text(TEXT("Driving: W/S gas & brake (hold S when stopped to reverse)   A/D steer   Space handbrake   C camera   Z camera height   B mirror   R restart"),
		W * 0.5f, H - 65 * U, FLinearColor(0.85f, 0.85f, 0.85f), 1.0f, true);
	DrawMinimap(40 * U, H * 0.25f, 300 * U);
}

void AM2DrivingTest::DrawRunning()
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	const FDiff& D = Diff();
	UChaosWheeledVehicleMovementComponent* M = Director ? Director->GetPlayerMove() : nullptr;

	// top-left card: test, time, stage, cones
	Panel(20 * U, 20 * U, 430 * U, 190 * U, FLinearColor(0, 0, 0, 0.5f));
	Text(FString::Printf(TEXT("DLIMS  -  %s"), Test().Name), 36 * U, 30 * U, FLinearColor(1, 0.85f, 0.25f), 1.25f);
	Text(FString::Printf(TEXT("%s (%s)"), D.Label, D.Name), 36 * U, 62 * U, FLinearColor(0.75f, 0.8f, 0.85f), 0.95f);
	const float Left = D.Time - Elapsed;
	const bool bLow = Left < (D.Time > 60 ? 30.f : 20.f);
	Text(TimeText(Elapsed), 36 * U, 92 * U, bLow && FMath::Fmod(Clock, 0.6f) < 0.35f ? FLinearColor(1, 0.35f, 0.25f) : FLinearColor::White, 2.0f, false, true);
	Text(FString::Printf(TEXT("/ %d s"), FMath::RoundToInt(D.Time)), 230 * U, 112 * U, FLinearColor(0.75f, 0.75f, 0.75f), 1.1f);
	Text(FString::Printf(TEXT("Stage %d / %d"), Stage, Test().Stages), 36 * U, 168 * U, FLinearColor(0.7f, 0.9f, 1), 1.15f);
	Text(FString::Printf(TEXT("Cones %d"), ConesHit), 250 * U, 168 * U, ConesHit > 0 ? FLinearColor(1, 0.3f, 0.25f) : FLinearColor(0.4f, 1, 0.5f), 1.15f);
	if (!Test().bAllowAdjust && Stage == 2)
		Text(FString::Printf(TEXT("Forward corrections %d / 1"), RevCorrections), 36 * U, 218 * U, RevCorrections > 0 ? FLinearColor(1, 0.75f, 0.3f) : FLinearColor(0.85f, 0.85f, 0.85f), 1.0f);

	// speed + gear (bottom right)
	const int32 G = M ? M->GetCurrentGear() : 0;
	Text(G < 0 ? TEXT("R") : G == 0 ? TEXT("N") : TEXT("D"), W - 150 * U, H - 170 * U, G < 0 ? FLinearColor(1, 0.6f, 0.2f) : FLinearColor::White, 2.6f, true, true);
	Text(FString::Printf(TEXT("%d km/h"), FMath::RoundToInt(FMath::Abs(Speed) * 3.6f)), W - 150 * U, H - 85 * U, FLinearColor::White, 1.3f, true);
	if (StillTime > 0 && bMoved && Phase == EM2TestPhase::Running && ConesHit == 0)
	{
		const float MaxStill = Test().bAllowAdjust ? FMath::Max(D.Hesitate, 14.f) : D.Hesitate;
		if (StillTime > MaxStill * 0.5f)
			Text(FString::Printf(TEXT("Stopped %.1f / %.0f s"), StillTime, MaxStill), W - 150 * U, H - 215 * U, FLinearColor(1, 0.8f, 0.3f), 1.0f, true);
	}

	// rear-view mirror (top centre, flipped like a real mirror)
	if (Director && Director->ShowScreenMirror())
	{
		const float MW = 460 * U, MH = 135 * U, MX = W * 0.5f - MW * 0.5f, MYp = 12 * U;
		Panel(MX - 5 * U, MYp - 5 * U, MW + 10 * U, MH + 10 * U, FLinearColor(0.02f, 0.02f, 0.02f, 0.95f));
		HudRef->DrawTexture(Director->GetMirrorTexture(), MX, MYp, MW, MH, 1.f, 0.f, -1.f, 1.f);
	}

	// examiner banner (bottom centre)
	const FLinearColor BannerCol = Banner == 2 ? FLinearColor(0.55f, 0.04f, 0.03f, 0.8f) : Banner == 1 ? FLinearColor(0.6f, 0.35f, 0.02f, 0.8f) : FLinearColor(0.02f, 0.25f, 0.1f, 0.8f);
	Panel(W * 0.5f - 640 * U, H - 120 * U, 1280 * U, 48 * U, BannerCol);
	Text(Examiner, W * 0.5f, H - 111 * U, FLinearColor::White, 1.0f, true);

	// toast
	if (ToastTimer > 0 && !ToastText.IsEmpty())
	{
		const float A = FMath::Clamp(ToastTimer * 2.f, 0.f, 1.f);
		Panel(W * 0.5f - 420 * U, H * 0.24f - 8 * U, 840 * U, 52 * U, bToastGood ? FLinearColor(0.02f, 0.4f, 0.15f, 0.75f * A) : FLinearColor(0.6f, 0.05f, 0.03f, 0.75f * A));
		Text(ToastText, W * 0.5f, H * 0.24f, FLinearColor(1, 1, 1, A), 1.35f, true);
	}
	Text(TEXT("R: restart   Esc: test menu   Z: camera height   C: camera   B: mirror"), W * 0.5f, H - 40 * U, FLinearColor(0.8f, 0.8f, 0.8f, 0.8f), 0.9f, true);
	DrawMinimap(W - 290 * U, 20 * U, 270 * U);
}

void AM2DrivingTest::DrawResult()
{
	const float W = Canvas->ClipX, H = Canvas->ClipY;
	const float PW = 900 * U, PH = 360 * U, X = W * 0.5f - PW * 0.5f, Y = H * 0.26f;
	Panel(X, Y, PW, PH, FLinearColor(0.02f, 0.02f, 0.03f, 0.88f));
	Panel(X, Y, PW, 70 * U, bPassed ? FLinearColor(0.03f, 0.5f, 0.18f, 1) : FLinearColor(0.6f, 0.05f, 0.04f, 1));
	Text(bPassed ? TEXT("PASSED") : TEXT("FAILED"), W * 0.5f, Y + 12 * U, FLinearColor::White, 2.2f, true, true);
	Text(Test().Name, W * 0.5f, Y + 90 * U, FLinearColor(1, 0.85f, 0.3f), 1.4f, true);
	Text(ResultReason, W * 0.5f, Y + 140 * U, FLinearColor::White, 1.05f, true);
	Text(FString::Printf(TEXT("Time %s   |   cones %d   |   %s"), *TimeText(Elapsed), ConesHit, Diff().Label), W * 0.5f, Y + 190 * U, FLinearColor(0.8f, 0.85f, 0.9f), 1.15f, true);
	int32 NumPassed = 0;
	for (bool b : Passed) NumPassed += b ? 1 : 0;
	Text(FString::Printf(TEXT("Tests passed this session: %d / %d"), NumPassed, (int32)EM2TestKind::Count), W * 0.5f, Y + 230 * U, FLinearColor(0.6f, 1, 0.6f), 1.05f, true);
	Text(TEXT("ENTER / R: try again      N: next test      Esc: test menu"), W * 0.5f, Y + 295 * U, FLinearColor(0.8f, 0.9f, 1), 1.25f, true);
}

void AM2DrivingTest::DrawMinimap(float X0, float Y0, float Size)
{
	// test space x -27..27, z -22..22 (forward is up)
	const float S = Size / 56.f;
	const float H = 46.f * S;
	Panel(X0, Y0, Size, H, FLinearColor(0, 0, 0, 0.5f));
	auto P = [&](double X, double Z) { return FVector2D(X0 + Size * 0.5f + X * S, Y0 + H * 0.5f + Z * S); };
	for (const FMapZone& Zd : MapZones)
	{
		const FVector2D A = P(FMath::Min(Zd.R.X1, Zd.R.X2), FMath::Min(Zd.R.Z1, Zd.R.Z2));
		const FVector2D B = P(FMath::Max(Zd.R.X1, Zd.R.X2), FMath::Max(Zd.R.Z1, Zd.R.Z2));
		FLinearColor C = Zd.Color; C.A = 0.55f;
		Panel(A.X, A.Y, B.X - A.X, B.Y - A.Y, C);
	}
	for (const FMapLine& L : MapLines)
	{
		FCanvasLineItem Li(P(L.X1, L.Z1), P(L.X2, L.Z2));
		Li.SetColor(L.Color);
		Li.LineThickness = 2.f;
		Canvas->DrawItem(Li);
	}
	for (const FM2TestCone& C : Cones)
	{
		const FVector2D Cp = P(C.X, C.Z);
		Panel(Cp.X - 2.5f * U, Cp.Y - 2.5f * U, 5 * U, 5 * U, C.bHit ? FLinearColor(1, 0.1f, 0.1f) : FLinearColor(1, 0.5f, 0.1f));
	}
	// the car
	const double Hw = CarWn * 0.5, Hl = CarLn * 0.5;
	FVector2D Cn[4];
	const int32 Sx[4] = { -1, 1, 1, -1 }, Sz[4] = { 1, 1, -1, -1 };
	for (int32 i = 0; i < 4; ++i) Cn[i] = P(CX + RX * Sx[i] * Hw + FX * Sz[i] * Hl, CZ + RZ * Sx[i] * Hw + FZ * Sz[i] * Hl);
	for (int32 i = 0; i < 4; ++i)
	{
		FCanvasLineItem Li(Cn[i], Cn[(i + 1) % 4]);
		Li.SetColor(i == 0 ? FLinearColor(0.3f, 1, 1) : FLinearColor::White);   // front edge in cyan
		Li.LineThickness = 2.5f;
		Canvas->DrawItem(Li);
	}
}
