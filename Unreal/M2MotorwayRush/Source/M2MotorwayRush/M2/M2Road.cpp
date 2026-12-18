// M-2 Motorway Rush - the motorway, built from real OpenStreetMap/SRTM data.
#include "M2Road.h"
#include "ProceduralMeshComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/TextRenderComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Kismet/GameplayStatics.h"
#include "GameFramework/Pawn.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

// ---------------------------------------------------------------------------------------------
// Road data
// ---------------------------------------------------------------------------------------------

FM2RoadData& FM2RoadData::Get()
{
	static FM2RoadData Data;
	return Data;
}

FM2RoadData::FM2RoadData()
{
	Load();
}

void FM2RoadData::BuildFallback()
{
	Pos.Reset();
	Yaws.Reset();
	for (int32 i = 0; i < 12000; ++i)
	{
		Pos.Add(FVector(i * StepCm, 0, 0));
		Yaws.Add(0.f);
	}
}

static double WrapDeg(double D)
{
	while (D > 180.0) D -= 360.0;
	while (D <= -180.0) D += 360.0;
	return D;
}

static void BoxSmooth(TArray<double>& A, int32 Half)
{
	const int32 N = A.Num();
	if (N < 3) return;
	TArray<double> Prefix;
	Prefix.SetNumZeroed(N + 1);
	for (int32 i = 0; i < N; ++i) Prefix[i + 1] = Prefix[i] + A[i];
	TArray<double> Out;
	Out.SetNumUninitialized(N);
	for (int32 i = 0; i < N; ++i)
	{
		const int32 L = FMath::Max(0, i - Half), R = FMath::Min(N - 1, i + Half);
		Out[i] = (Prefix[R + 1] - Prefix[L]) / (R - L + 1);
	}
	A = MoveTemp(Out);
}

void FM2RoadData::Load()
{
	const FString Dir = FPaths::ProjectContentDir() / TEXT("Data");
	TArray<FString> Lines;
	if (!FFileHelper::LoadFileToStringArray(Lines, *(Dir / TEXT("m2_road.csv"))) || Lines.Num() < 100)
	{
		UE_LOG(LogTemp, Warning, TEXT("M2: m2_road.csv not found, using a straight road"));
		BuildFallback();
		return;
	}

	TArray<double> Head, Elev;
	for (const FString& L : Lines)
	{
		if (L.StartsWith(TEXT("#")) || L.IsEmpty()) continue;
		FString A, B;
		if (L.Split(TEXT(","), &A, &B))
		{
			Head.Add(FCString::Atod(*A));
			Elev.Add(FCString::Atod(*B));
		}
	}
	const int32 N = Head.Num();

	// Heading change per sample, smoothed, scaled so the compressed road keeps believable bends.
	TArray<double> DYaw;
	DYaw.SetNumZeroed(N);
	for (int32 i = 0; i + 1 < N; ++i)
	{
		double D = WrapDeg(Head[i + 1] - Head[i]);
		if (FMath::Abs(D) > 25.0) D = 0.0;   // data glitch
		DYaw[i] = D;
	}
	BoxSmooth(DYaw, 30);
	BoxSmooth(DYaw, 30);
	const double CurveScale = 0.32;
	const double MinRadiusCm = 420.0 * 100.0;
	const double MaxDYaw = FMath::RadiansToDegrees(StepCm / MinRadiusCm);

	TArray<double> Z = Elev;
	BoxSmooth(Z, 24);
	BoxSmooth(Z, 24);
	const double Z0 = Z[0];

	Pos.SetNum(N);
	Yaws.SetNum(N);
	double Yaw = Head[0];
	FVector P(0, 0, 0);
	for (int32 i = 0; i < N; ++i)
	{
		P.Z = (Z[i] - Z0) * 0.15 * 100.0;
		Pos[i] = P;
		Yaws[i] = (float)Yaw;
		const double D = FMath::Clamp(DYaw[i] * CurveScale, -MaxDYaw, MaxDYaw);
		const double Mid = FMath::DegreesToRadians(Yaw + D * 0.5);
		P.X += FMath::Cos(Mid) * StepCm;
		P.Y += FMath::Sin(Mid) * StepCm;
		Yaw += D;
	}

	// Places (interchanges, service areas, rivers)
	TArray<FString> PL;
	if (FFileHelper::LoadFileToStringArray(PL, *(Dir / TEXT("m2_places.csv"))))
	{
		for (const FString& L : PL)
		{
			TArray<FString> Parts;
			L.ParseIntoArray(Parts, TEXT(","), false);
			if (Parts.Num() >= 3)
			{
				FM2Place Pl;
				Pl.Km = FCString::Atof(*Parts[0]);
				Pl.Type = Parts[1];
				Pl.Name = Parts[2];
				Places.Add(Pl);
			}
		}
	}
	UE_LOG(LogTemp, Log, TEXT("M2: road loaded, %d samples, %.1f game km, %d places"), N, Length() / 100000.0, Places.Num());
}

const FM2Place* FM2RoadData::FindPlace(const FString& Contains) const
{
	for (const FM2Place& P : Places)
	{
		if (P.Name.Contains(Contains)) return &P;
	}
	return nullptr;
}

void FM2RoadData::Sample(double S, int32& I, double& T) const
{
	const double F = FMath::Clamp(S / StepCm, 0.0, (double)(Pos.Num() - 1) - 1e-6);
	I = FMath::Clamp((int32)F, 0, Pos.Num() - 2);
	T = F - I;
}

float FM2RoadData::Yaw(double S) const
{
	int32 I; double T;
	Sample(S, I, T);
	return Yaws[I] + (float)(WrapDeg(Yaws[I + 1] - Yaws[I]) * T);
}

FVector FM2RoadData::Forward(double S) const
{
	int32 I; double T;
	Sample(S, I, T);
	return (Pos[I + 1] - Pos[I]).GetSafeNormal();
}

FVector FM2RoadData::Right(double S) const
{
	const double Y = FMath::DegreesToRadians(Yaw(S));
	return FVector(-FMath::Sin(Y), FMath::Cos(Y), 0.0);
}

FVector FM2RoadData::Point(double S, double XMetres, double ZCm) const
{
	int32 I; double T;
	Sample(S, I, T);
	// allow S beyond ends by extrapolating
	FVector C = FMath::Lerp(Pos[I], Pos[I + 1], T);
	const double Over = S - Length();
	if (S < 0) C += Forward(0) * S;
	else if (Over > 0) C += Forward(Length()) * Over;
	return C + Right(S) * (XMetres * 100.0) + FVector(0, 0, ZCm);
}

FTransform FM2RoadData::Transform(double S, double XMetres, double ZCm, bool bFacingBack) const
{
	FVector F = Forward(S);
	if (bFacingBack) F = -F;
	return FTransform(FRotationMatrix::MakeFromX(F).Rotator(), Point(S, XMetres, ZCm));
}

void FM2RoadData::Project(const FVector& World, double& OutS, double& OutX, double HintS) const
{
	const int32 N = Pos.Num();
	int32 Lo, Hi;
	if (HintS < 0)
	{
		double Best = TNumericLimits<double>::Max();
		int32 BestI = 0;
		for (int32 i = 0; i < N; i += 20)
		{
			const double D = FVector::DistSquared2D(World, Pos[i]);
			if (D < Best) { Best = D; BestI = i; }
		}
		Lo = BestI - 25; Hi = BestI + 25;
	}
	else
	{
		const int32 C = (int32)(HintS / StepCm);
		Lo = C - 60; Hi = C + 60;
	}
	Lo = FMath::Clamp(Lo, 0, N - 2);
	Hi = FMath::Clamp(Hi, 0, N - 2);

	double Best = TNumericLimits<double>::Max();
	double BestS = 0;
	for (int32 i = Lo; i <= Hi; ++i)
	{
		const FVector A = Pos[i], B = Pos[i + 1];
		const FVector AB = B - A;
		const double T = FMath::Clamp(FVector::DotProduct(World - A, AB) / AB.SizeSquared(), 0.0, 1.0);
		const double D = FVector::DistSquared2D(World, A + AB * T);
		if (D < Best) { Best = D; BestS = (i + T) * StepCm; }
	}
	OutS = BestS;
	const FVector C = Point(BestS, 0);
	OutX = FVector::DotProduct(World - C, Right(BestS)) / 100.0;
}

int32 FM2RoadData::SpeedLimitAt(double S) const
{
	const double Km = SToKm(S);   // real km
	for (const FM2Place& P : Places)
	{
		if (P.Type == TEXT("toll") && FMath::Abs(P.Km - Km) < 0.5) return 40;
		if (P.Type == TEXT("services") && FMath::Abs(P.Km - Km) < 0.35) return 60;
	}
	if (Km > 209.02 && Km < 218.76) return 80;
	return 120;
}

// ---------------------------------------------------------------------------------------------
// Materials & meshes
// ---------------------------------------------------------------------------------------------

static UMaterialInterface* BaseSurfaceMaterial()
{
	static TWeakObjectPtr<UMaterialInterface> Cached;
	if (!Cached.IsValid())
	{
		UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/M2/Materials/M_M2Surface.M_M2Surface"));
		if (!M) M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial"));
		Cached = M;
	}
	return Cached.Get();
}

UMaterialInstanceDynamic* AM2Road::MakeColorMaterial(UObject* Outer, const FLinearColor& Color, float Roughness, float Metallic, float Emissive)
{
	UMaterialInstanceDynamic* MID = UMaterialInstanceDynamic::Create(BaseSurfaceMaterial(), Outer);
	MID->SetVectorParameterValue(TEXT("Color"), Color);
	MID->SetScalarParameterValue(TEXT("Roughness"), Roughness);
	MID->SetScalarParameterValue(TEXT("Metallic"), Metallic);
	MID->SetScalarParameterValue(TEXT("Emissive"), Emissive);
	MID->SetScalarParameterValue(TEXT("UseTex"), 0.f);
	return MID;
}

UMaterialInstanceDynamic* AM2Road::MakeTexturedMaterial(UObject* Outer, const TCHAR* TexturePath, const FLinearColor& Tint, float Roughness)
{
	UMaterialInstanceDynamic* MID = MakeColorMaterial(Outer, Tint, Roughness);
	if (UTexture2D* Tex = LoadObject<UTexture2D>(nullptr, TexturePath))
	{
		MID->SetTextureParameterValue(TEXT("Tex"), Tex);
		MID->SetScalarParameterValue(TEXT("UseTex"), 1.f);
	}
	return MID;
}

UStaticMesh* AM2Road::Cube()     { static TWeakObjectPtr<UStaticMesh> M; if (!M.IsValid()) M = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")); return M.Get(); }
UStaticMesh* AM2Road::Cylinder() { static TWeakObjectPtr<UStaticMesh> M; if (!M.IsValid()) M = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cylinder.Cylinder")); return M.Get(); }
UStaticMesh* AM2Road::Sphere()   { static TWeakObjectPtr<UStaticMesh> M; if (!M.IsValid()) M = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Sphere.Sphere")); return M.Get(); }
UStaticMesh* AM2Road::Cone()     { static TWeakObjectPtr<UStaticMesh> M; if (!M.IsValid()) M = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cone.Cone")); return M.Get(); }

void AM2Road::FitToLength(USceneComponent* C, const FBox& B, float LengthM, float YawFix)
{
	const FVector Size = B.GetSize();
	const bool bAlongY = Size.Y > Size.X;
	const double Long = FMath::Max(1.0, bAlongY ? Size.Y : Size.X);
	const double Scale = LengthM * 100.0 / Long;
	const FRotator Rot(0, (bAlongY ? -90.f : 0.f) + YawFix, 0);
	const FVector C0 = B.GetCenter();
	C->SetRelativeRotation(Rot);
	C->SetRelativeScale3D(FVector(Scale));
	C->SetRelativeLocation(-Rot.RotateVector(FVector(C0.X, C0.Y, B.Min.Z)) * Scale);
}

double FM2RoadData::ServiceCentreAt(double S, double MarginCm) const
{
	for (const FM2Place& P : Places)
		if (P.Type == TEXT("services") && FMath::Abs(KmToS(P.Km) - S) <= ServiceHalfCm + MarginCm) return KmToS(P.Km);
	return -1;
}

double FM2RoadData::NextServiceAfter(double S) const
{
	for (const FM2Place& P : Places)
		if (P.Type == TEXT("services") && KmToS(P.Km) > S) return KmToS(P.Km);
	return -1;
}

// ---------------------------------------------------------------------------------------------
// Road actor
// ---------------------------------------------------------------------------------------------

AM2Road::AM2Road()
{
	PrimaryActorTick.bCanEverTick = true;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

void AM2Road::BeginPlay()
{
	Super::BeginPlay();
	const TCHAR* T = TEXT("/Game/M2/Textures/");
	Mats.Add(TEXT("asphalt"), MakeTexturedMaterial(this, *(FString(T) + TEXT("asphalt_diff.asphalt_diff")), FLinearColor(0.55f, 0.55f, 0.57f), 0.85f));
	Mats.Add(TEXT("grass"), MakeTexturedMaterial(this, *(FString(T) + TEXT("grass_ground.grass_ground")), FLinearColor(0.75f, 0.8f, 0.6f), 0.95f));
	Mats.Add(TEXT("field"), MakeTexturedMaterial(this, *(FString(T) + TEXT("grass_dry.grass_dry")), FLinearColor(0.8f, 0.78f, 0.6f), 0.95f));
	Mats.Add(TEXT("soil"), MakeTexturedMaterial(this, *(FString(T) + TEXT("soil_field.soil_field")), FLinearColor(0.85f, 0.8f, 0.7f), 0.95f));
	Mats.Add(TEXT("concrete"), MakeTexturedMaterial(this, *(FString(T) + TEXT("concrete.concrete")), FLinearColor(0.85f, 0.85f, 0.85f), 0.8f));
	Mats.Add(TEXT("white"), MakeColorMaterial(this, FLinearColor(0.85f, 0.85f, 0.82f), 0.5f));
	Mats.Add(TEXT("yellow"), MakeColorMaterial(this, FLinearColor(0.9f, 0.65f, 0.05f), 0.5f));
	Mats.Add(TEXT("steel"), MakeColorMaterial(this, FLinearColor(0.62f, 0.64f, 0.66f), 0.35f, 0.9f));
	Mats.Add(TEXT("trunk"), MakeTexturedMaterial(this, TEXT("/Game/M2/Textures/bark_bluegum.bark_bluegum"), FLinearColor(0.7f, 0.65f, 0.6f), 0.9f));
	Mats.Add(TEXT("leaf"), MakeColorMaterial(this, FLinearColor(0.12f, 0.24f, 0.06f), 0.85f));
	Mats.Add(TEXT("leaf2"), MakeColorMaterial(this, FLinearColor(0.2f, 0.3f, 0.08f), 0.85f));
	Mats.Add(TEXT("sign"), MakeColorMaterial(this, FLinearColor(0.0f, 0.25f, 0.08f), 0.4f));
	Mats.Add(TEXT("red"), MakeColorMaterial(this, FLinearColor(0.7f, 0.02f, 0.02f), 0.4f));
	Mats.Add(TEXT("brick"), MakeColorMaterial(this, FLinearColor(0.45f, 0.2f, 0.12f), 0.9f));
	Mats.Add(TEXT("plaster"), MakeColorMaterial(this, FLinearColor(0.75f, 0.7f, 0.6f), 0.9f));
	Mats.Add(TEXT("dark"), MakeColorMaterial(this, FLinearColor(0.05f, 0.05f, 0.05f), 0.6f));
	Mats.Add(TEXT("bay"), MakeColorMaterial(this, FLinearColor(0.05f, 0.8f, 0.15f), 0.6f, 0.f, 0.6f));
	Mats.Add(TEXT("green"), MakeColorMaterial(this, FLinearColor(0.02f, 0.3f, 0.1f), 0.5f));

	// ground under the player before physics starts
	BuildAround(FM2RoadData::KmToS(0.7));
}

void AM2Road::BuildAround(double S)
{
	const int32 C = FMath::FloorToInt(S / (SamplesPerChunk * FM2RoadData::Get().StepCm));
	for (int32 i = C - ChunksBehind; i <= C + ChunksAhead; ++i) BuildChunk(i);
}

void AM2Road::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	APawn* P = UGameplayStatics::GetPlayerPawn(this, 0);
	if (!P) return;
	static double Hint = -1;
	double S, X;
	FM2RoadData::Get().Project(P->GetActorLocation(), S, X, Hint);
	Hint = S;

	const double ChunkLen = SamplesPerChunk * FM2RoadData::Get().StepCm;
	const int32 C = FMath::FloorToInt(S / ChunkLen);
	const int32 MaxChunk = FMath::CeilToInt(FM2RoadData::Get().Length() / ChunkLen) + 2;

	// destroy far chunks
	for (int32 i = Chunks.Num() - 1; i >= 0; --i)
	{
		if (Chunks[i].Index < C - ChunksBehind - 1 || Chunks[i].Index > C + ChunksAhead + 1)
		{
			DestroyChunk(Chunks[i]);
			Chunks.RemoveAt(i);
		}
	}
	// build missing chunks, nearest first, two per frame
	int32 Built = 0;
	for (int32 d = 0; d <= ChunksAhead && Built < 2; ++d)
	{
		for (int32 Sign = 1; Sign >= -1 && Built < 2; Sign -= 2)
		{
			const int32 Idx = C + d * Sign;
			if (Sign < 0 && d > ChunksBehind) continue;
			if (Idx < -2 || Idx > MaxChunk) continue;
			if (!Chunks.ContainsByPredicate([Idx](const FM2RoadChunk& K) { return K.Index == Idx; }))
			{
				BuildChunk(Idx);
				++Built;
			}
			if (d == 0) break;
		}
	}
}

void AM2Road::DestroyChunk(FM2RoadChunk& Chunk)
{
	if (Chunk.Mesh) Chunk.Mesh->DestroyComponent();
	for (UActorComponent* C : Chunk.Extras) if (C) C->DestroyComponent();
	Chunk.Extras.Reset();
}

namespace
{
	struct FSectionBuilder
	{
		TArray<FVector> V;
		TArray<int32> Tri;
		TArray<FVector> N;
		TArray<FVector2D> UV;

		// Adds a ribbon between two lateral offsets along the chunk samples.
		void Ribbon(const FM2RoadData& R, const FVector& Origin, int32 I0, int32 I1, double X0, double X1, double Z0, double Z1, double UScale, double VScale, double DashOn = 0, double DashOff = 0)
		{
			for (int32 i = I0; i < I1; ++i)
			{
				const double SA = i * R.StepCm, SB = (i + 1) * R.StepCm;
				if (DashOn > 0)
				{
					const double M = FMath::Fmod(SA / 100.0, DashOn + DashOff);
					if (M > DashOn) continue;
				}
				const int32 B = V.Num();
				V.Add(R.Point(SA, X0, Z0) - Origin);
				V.Add(R.Point(SA, X1, Z1) - Origin);
				V.Add(R.Point(SB, X0, Z0) - Origin);
				V.Add(R.Point(SB, X1, Z1) - Origin);
				const double VA = SA / 100.0 * VScale, VB = SB / 100.0 * VScale;
				UV.Add(FVector2D(X0 * UScale, VA));
				UV.Add(FVector2D(X1 * UScale, VA));
				UV.Add(FVector2D(X0 * UScale, VB));
				UV.Add(FVector2D(X1 * UScale, VB));
				const FVector Nrm = FVector::CrossProduct(V[B + 2] - V[B], V[B + 1] - V[B]).GetSafeNormal();
				const bool bFlip = Nrm.Z < 0;
				const FVector Up = bFlip ? -Nrm : Nrm;
				N.Add(Up); N.Add(Up); N.Add(Up); N.Add(Up);
				// UE front faces wind the other way round: this order makes the top side visible
				if (bFlip) { Tri.Append({ B, B + 2, B + 1, B + 1, B + 2, B + 3 }); }
				else { Tri.Append({ B, B + 1, B + 2, B + 1, B + 3, B + 2 }); }
			}
		}

		// Vertical two-sided strip (guardrail beam).
		void Wall(const FM2RoadData& R, const FVector& Origin, int32 I0, int32 I1, double X, double ZLo, double ZHi)
		{
			for (int32 i = I0; i < I1; ++i)
			{
				const double SA = i * R.StepCm, SB = (i + 1) * R.StepCm;
				for (int32 Side = 0; Side < 2; ++Side)
				{
					const int32 B = V.Num();
					const FVector Out = R.Right(SA) * (Side ? 1.0 : -1.0);
					V.Add(R.Point(SA, X, ZLo) - Origin);
					V.Add(R.Point(SA, X, ZHi) - Origin);
					V.Add(R.Point(SB, X, ZLo) - Origin);
					V.Add(R.Point(SB, X, ZHi) - Origin);
					UV.Add(FVector2D(0, SA / 100)); UV.Add(FVector2D(1, SA / 100)); UV.Add(FVector2D(0, SB / 100)); UV.Add(FVector2D(1, SB / 100));
					N.Add(Out); N.Add(Out); N.Add(Out); N.Add(Out);
					const FVector Face = FVector::CrossProduct(V[B + 2] - V[B], V[B + 1] - V[B]);
					if (FVector::DotProduct(Face, Out) < 0) Tri.Append({ B, B + 2, B + 1, B + 1, B + 2, B + 3 });
					else Tri.Append({ B, B + 1, B + 2, B + 1, B + 3, B + 2 });
				}
			}
		}
	};
}

void AM2Road::BuildChunk(int32 ChunkIndex)
{
	const FM2RoadData& R = FM2RoadData::Get();
	if (Chunks.ContainsByPredicate([ChunkIndex](const FM2RoadChunk& K) { return K.Index == ChunkIndex; })) return;

	FM2RoadChunk Chunk;
	Chunk.Index = ChunkIndex;
	const int32 I0 = ChunkIndex * SamplesPerChunk;
	const int32 I1 = I0 + SamplesPerChunk;
	const double S0 = I0 * R.StepCm;
	const FVector Origin = R.Point(S0, 0);

	UProceduralMeshComponent* PM = NewObject<UProceduralMeshComponent>(this);
	PM->SetupAttachment(RootComponent);
	PM->bUseAsyncCooking = false;
	PM->SetCastShadow(true);
	PM->RegisterComponent();
	PM->SetWorldLocation(Origin);
	PM->SetCollisionProfileName(TEXT("BlockAll"));
	Chunk.Mesh = PM;

	// Cross-section, metres (x < 0 = our carriageway). Heights in cm.
	FSectionBuilder Asphalt, Verge, Field, White, Yellow, Steel;
	Asphalt.Ribbon(R, Origin, I0, I1, -18.5, -2.2, 0, 0, 0.25, 0.25);
	Asphalt.Ribbon(R, Origin, I0, I1, 2.2, 18.5, 0, 0, 0.25, 0.25);
	Verge.Ribbon(R, Origin, I0, I1, -2.2, 2.2, 0, 0, 0.2, 0.2);                   // median
	Verge.Ribbon(R, Origin, I0, I1, -32, -18.5, -90, 0, 0.2, 0.2);                // embankment left
	Verge.Ribbon(R, Origin, I0, I1, 18.5, 32, 0, -90, 0.2, 0.2);                  // embankment right
	Field.Ribbon(R, Origin, I0, I1, -420, -32, -110, -90, 0.03, 0.03);
	Field.Ribbon(R, Origin, I0, I1, 32, 420, -90, -110, 0.03, 0.03);

	// Lane lines: edge (white), lane dividers (white, dashed 6 m / 9 m), median edge (yellow)
	const double LZ = 1.2;
	for (double Sgn : { -1.0, 1.0 })
	{
		White.Ribbon(R, Origin, I0, I1, Sgn * 13.6, Sgn * 13.4, LZ, LZ, 1, 1);
		White.Ribbon(R, Origin, I0, I1, Sgn * 10.0, Sgn * 9.8, LZ, LZ, 1, 1, 6.0, 9.0);
		White.Ribbon(R, Origin, I0, I1, Sgn * 6.4, Sgn * 6.2, LZ, LZ, 1, 1, 6.0, 9.0);
		Yellow.Ribbon(R, Origin, I0, I1, Sgn * 2.8, Sgn * 2.6, LZ, LZ, 1, 1);
		// rumble strip hint on the shoulder
		White.Ribbon(R, Origin, I0, I1, Sgn * 14.2, Sgn * 14.0, LZ, LZ, 1, 1, 0.4, 0.6);
	}
	// Service-area forecourt: the left guardrail opens and a paved apron with pumps runs beside the shoulder
	int32 SvA = I1, SvB = I1;   // sample range of the forecourt inside this chunk
	double SvCentre = -1;
	for (int32 i = I0; i < I1; ++i)
	{
		const double C = R.ServiceCentreAt(i * R.StepCm);
		if (C >= 0) { if (SvA == I1) { SvA = i; SvCentre = C; } SvB = i + 1; }
	}
	if (SvA < SvB)
	{
		Asphalt.Ribbon(R, Origin, SvA, SvB, FM2RoadData::ServiceOuterX, -18.5, 2, 2, 0.25, 0.25);
		Steel.Wall(R, Origin, I0, SvA, -17.3, 35, 80);
		Steel.Wall(R, Origin, SvB, I1, -17.3, 35, 80);
	}
	else
	{
		Steel.Wall(R, Origin, I0, I1, -17.3, 35, 80);
	}
	// Guardrails: outer edges and both sides of the median
	Steel.Wall(R, Origin, I0, I1, 17.3, 35, 80);
	Steel.Wall(R, Origin, I0, I1, -1.0, 35, 80);
	Steel.Wall(R, Origin, I0, I1, 1.0, 35, 80);

	const TArray<FLinearColor> NoColors;
	const TArray<FProcMeshTangent> NoTangents;
	auto Add = [&](int32 Idx, FSectionBuilder& B, const TCHAR* Mat, bool bCollide)
	{
		if (B.V.Num() == 0) return;
		PM->CreateMeshSection_LinearColor(Idx, B.V, B.Tri, B.N, B.UV, NoColors, NoTangents, bCollide);
		PM->SetMaterial(Idx, Mats.FindRef(Mat));
	};
	Add(0, Asphalt, TEXT("asphalt"), true);
	Add(1, Verge, TEXT("grass"), true);
	Add(2, Field, ChunkIndex % 3 == 0 ? TEXT("soil") : TEXT("field"), true);
	Add(3, White, TEXT("white"), false);
	Add(4, Yellow, TEXT("yellow"), false);
	Add(5, Steel, TEXT("steel"), true);

	AddInstancedProps(Chunk, ChunkIndex);
	AddSigns(Chunk, S0, I1 * R.StepCm);
	// build the station once, in the chunk that holds its centre
	if (SvCentre >= S0 && SvCentre < I1 * R.StepCm) AddServiceArea(Chunk, SvCentre);
	Chunks.Add(Chunk);
}

void AM2Road::AddServiceArea(FM2RoadChunk& Chunk, double C)
{
	const FM2RoadData& R = FM2RoadData::Get();
	UMaterialInterface* Canopy = Mats.FindRef(TEXT("white"));
	UMaterialInterface* Green = Mats.FindRef(TEXT("green"));
	UMaterialInterface* Red = Mats.FindRef(TEXT("red"));
	UMaterialInterface* Dark = Mats.FindRef(TEXT("dark"));
	UMaterialInterface* Plaster = Mats.FindRef(TEXT("plaster"));
	UMaterialInterface* Bay = Mats.FindRef(TEXT("bay"));
	auto At = [&](double S, double X, double Zcm) { return FTransform(FRotator(0, R.Yaw(S), 0), R.Point(S, X, Zcm)); };

	// canopy on columns over the pump island
	NewBox(Chunk, At(C, -26.0, 620), FVector(24, 9, 0.6), Canopy, false);
	NewBox(Chunk, At(C, -26.0, 570), FVector(24.2, 9.2, 0.4), Green, false);
	for (double dS : { -1000.0, 0.0, 1000.0 })
		for (double X : { -22.5, -29.5 })
			NewBox(Chunk, At(C + dS, X, 290), FVector(0.4, 0.4, 5.6), Canopy, true);
	// pumps + green stop bays (stop in a bay to refuel)
	for (double dS : { -600.0, 0.0, 600.0 })
	{
		NewBox(Chunk, At(C + dS, -26.0, 90), FVector(1.0, 0.6, 1.8), Red, true);
		NewBox(Chunk, At(C + dS, -26.0, 190), FVector(1.05, 0.65, 0.3), Dark, false);
		NewBox(Chunk, At(C + dS, -23.2, 4), FVector(5.5, 3.0, 0.04), Bay, false);
	}
	// shop + price totem
	NewBox(Chunk, At(C + 2200, -27.0, 200), FVector(9, 5, 4), Plaster, true);
	NewBox(Chunk, At(C + 2200, -24.4, 330), FVector(9.2, 0.2, 1.2), Green, false);
	NewText(Chunk, TEXT("TUCK SHOP  -  CHAI  -  SAMOSA"), FTransform(FRotator(0, R.Yaw(C) - 90, 0), R.Point(C + 2200, -24.2, 330)), 60, FColor::White);
	NewBox(Chunk, At(C - 2400, -20.5, 450), FVector(0.4, 0.4, 9), Dark, true);
	NewBox(Chunk, At(C - 2400, -20.5, 900), FVector(0.5, 3.0, 2.6), Green, false);
	const FQuat Face = FRotator(0, R.Yaw(C) + 180, 0).Quaternion();
	NewText(Chunk, TEXT("PETROL"), FTransform(Face, R.Point(C - 2400 - 30, -20.5, 960)), 70, FColor::White);
	NewText(Chunk, TEXT("Rs 264.61"), FTransform(Face, R.Point(C - 2400 - 30, -20.5, 850)), 55, FColor::Yellow);
	NewText(Chunk, TEXT("FUEL  -  stop in a green bay"), FTransform(Face, R.Point(C - 1250, -26.0, 640)), 55, FColor::White);
}

UInstancedStaticMeshComponent* AM2Road::NewISM(FM2RoadChunk& Chunk, UStaticMesh* Mesh, UMaterialInterface* Mat, bool bCollide)
{
	UInstancedStaticMeshComponent* C = NewObject<UInstancedStaticMeshComponent>(this);
	C->SetStaticMesh(Mesh);
	C->SetMaterial(0, Mat);
	C->SetMobility(EComponentMobility::Movable);
	C->SetCollisionEnabled(bCollide ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::NoCollision);
	C->SetupAttachment(RootComponent);
	C->RegisterComponent();
	Chunk.Extras.Add(C);
	return C;
}

UTextRenderComponent* AM2Road::NewText(FM2RoadChunk& Chunk, const FString& Text, const FTransform& Xf, float Size, const FColor& Color)
{
	UTextRenderComponent* T = NewObject<UTextRenderComponent>(this);
	T->SetupAttachment(RootComponent);
	T->RegisterComponent();
	T->SetWorldTransform(Xf);
	T->SetText(FText::FromString(Text));
	T->SetWorldSize(Size);
	T->SetTextRenderColor(Color);
	T->SetHorizontalAlignment(EHTA_Center);
	T->SetVerticalAlignment(EVRTA_TextCenter);
	T->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Chunk.Extras.Add(T);
	return T;
}

void AM2Road::NewBox(FM2RoadChunk& Chunk, const FTransform& Xf, const FVector& SizeM, UMaterialInterface* Mat, bool bCollide)
{
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->SetStaticMesh(Cube());
	C->SetMaterial(0, Mat);
	C->SetupAttachment(RootComponent);
	C->SetCollisionEnabled(bCollide ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::NoCollision);
	C->RegisterComponent();
	FTransform T = Xf;
	T.SetScale3D(SizeM);
	C->SetWorldTransform(T);
	Chunk.Extras.Add(C);
}

void AM2Road::AddInstancedProps(FM2RoadChunk& Chunk, int32 ChunkIndex)
{
	const FM2RoadData& R = FM2RoadData::Get();
	FRandomStream Rng(ChunkIndex * 7919 + 13);
	const double S0 = ChunkIndex * SamplesPerChunk * R.StepCm;
	const double Len = SamplesPerChunk * R.StepCm;

	// guardrail posts every 4 m
	UInstancedStaticMeshComponent* Posts = NewISM(Chunk, Cube(), Mats.FindRef(TEXT("steel")), false);
	for (double S = S0; S < S0 + Len; S += 400.0)
	{
		for (double X : { -17.45, 17.45, -1.15, 1.15 })
		{
			if (X < -17 && R.ServiceCentreAt(S) >= 0) continue;
			FTransform T = R.Transform(S, X, 40);
			T.SetScale3D(FVector(0.12, 0.12, 0.8));
			Posts->AddInstance(T, true);
		}
	}

	// motorway fence posts
	UInstancedStaticMeshComponent* Fence = NewISM(Chunk, Cube(), Mats.FindRef(TEXT("concrete")), false);
	for (double S = S0; S < S0 + Len; S += 300.0)
	{
		for (double X : { -31.0, 31.0 })
		{
			FTransform T = R.Transform(S, X, -20);
			T.SetScale3D(FVector(0.1, 0.1, 1.6));
			Fence->AddInstance(T, true);
		}
	}

	// trees: rows of eucalyptus/sheesham along the fence + scattered field trees
	UInstancedStaticMeshComponent* Trunks = NewISM(Chunk, Cylinder(), Mats.FindRef(TEXT("trunk")), true);
	UInstancedStaticMeshComponent* Leaves = NewISM(Chunk, Sphere(), Mats.FindRef(TEXT("leaf")), false);
	UInstancedStaticMeshComponent* Leaves2 = NewISM(Chunk, Sphere(), Mats.FindRef(TEXT("leaf2")), false);
	auto Tree = [&](double S, double X, double H)
	{
		const FVector Base = R.Point(S, X, X < 0 ? -95 : -95);
		const double Trunk = 0.25 + Rng.FRand() * 0.15;
		Trunks->AddInstance(FTransform(FRotator(Rng.FRandRange(-4, 4), 0, Rng.FRandRange(-4, 4)), Base + FVector(0, 0, H * 50), FVector(Trunk, Trunk, H)), true);
		const double W = H * (0.35 + Rng.FRand() * 0.25);
		(Rng.FRand() < 0.5 ? Leaves : Leaves2)->AddInstance(FTransform(FRotator(0, Rng.FRand() * 360, 0), Base + FVector(0, 0, H * 100 * 0.85), FVector(W, W, W * 0.8)), true);
		if (Rng.FRand() < 0.6)
			Leaves->AddInstance(FTransform(FRotator::ZeroRotator, Base + FVector(Rng.FRandRange(-150, 150), Rng.FRandRange(-150, 150), H * 100 * 0.65), FVector(W * 0.7)), true);
	};
	for (double S = S0 + Rng.FRand() * 600; S < S0 + Len; S += 600 + Rng.FRand() * 900)
	{
		Tree(S, -(35 + Rng.FRand() * 6), 7 + Rng.FRand() * 8);
		Tree(S + Rng.FRand() * 400, 35 + Rng.FRand() * 6, 7 + Rng.FRand() * 8);
	}
	for (int32 k = 0; k < 14; ++k)
	{
		const double X = (Rng.FRand() < 0.5 ? -1 : 1) * (45 + Rng.FRand() * 330);
		Tree(S0 + Rng.FRand() * Len, X, 6 + Rng.FRand() * 9);
	}

	// villages: brick houses with flat roofs, every few chunks
	if (Rng.FRand() < 0.35)
	{
		UInstancedStaticMeshComponent* Brick = NewISM(Chunk, Cube(), Mats.FindRef(TEXT("brick")), false);
		UInstancedStaticMeshComponent* Plaster = NewISM(Chunk, Cube(), Mats.FindRef(TEXT("plaster")), false);
		const double Side = Rng.FRand() < 0.5 ? -1 : 1;
		const double Cx = Side * (90 + Rng.FRand() * 200);
		const double Cs = S0 + Rng.FRand() * Len;
		const int32 Houses = 4 + Rng.RandRange(0, 8);
		UStaticMesh* MudHouse = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/mudhouse/mudhouse.mudhouse"));
		for (int32 h = 0; h < Houses; ++h)
		{
			const double X = Cx + Rng.FRandRange(-40, 40);
			const double S = Cs + Rng.FRandRange(-3500, 3500);
			const double Hh = 3 + Rng.RandRange(0, 1) * 3;
			const FVector Base = R.Point(S, X, -100);
			FRotator Rot(0, R.Yaw(S) + Rng.FRandRange(-10, 10), 0);
			if (MudHouse && Rng.FRand() < 0.5)
			{
				UStaticMeshComponent* H = NewObject<UStaticMeshComponent>(this);
				H->SetStaticMesh(MudHouse);
				H->SetCollisionEnabled(ECollisionEnabled::NoCollision);
				H->SetupAttachment(RootComponent);
				H->RegisterComponent();
				H->SetWorldLocationAndRotation(Base, Rot);
				H->SetWorldScale3D(FVector(0.6 + Rng.FRand() * 0.4));
				Chunk.Extras.Add(H);
				continue;
			}
			(Rng.FRand() < 0.6 ? Brick : Plaster)->AddInstance(FTransform(Rot, Base + FVector(0, 0, Hh * 50), FVector(6 + Rng.FRand() * 8, 6 + Rng.FRand() * 6, Hh)), true);
		}
		// every village has its mosque
		if (UStaticMesh* Mosque = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/mosque/mosque.mosque")))
		{
			USceneComponent* Pivot = NewObject<USceneComponent>(this);
			Pivot->SetupAttachment(RootComponent);
			Pivot->RegisterComponent();
			Pivot->SetWorldLocationAndRotation(R.Point(Cs, Cx + Side * 45, -100), FRotator(0, R.Yaw(Cs) + 90, 0));
			UStaticMeshComponent* M = NewObject<UStaticMeshComponent>(this);
			M->SetStaticMesh(Mosque);
			M->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			M->SetupAttachment(Pivot);
			M->RegisterComponent();
			FitToLength(M, Mosque->GetBoundingBox(), 24.f);
			Chunk.Extras.Add(M);
			Chunk.Extras.Add(Pivot);
		}
	}
}

void AM2Road::AddTollPlaza(FM2RoadChunk& Chunk, double S, const FString& Name)
{
	const FM2RoadData& R = FM2RoadData::Get();
	UMaterialInterface* White = Mats.FindRef(TEXT("white"));
	UMaterialInterface* Green = Mats.FindRef(TEXT("green"));
	UMaterialInterface* Concrete = Mats.FindRef(TEXT("concrete"));
	// canopy
	NewBox(Chunk, R.Transform(S, 0, 700), FVector(14, 40, 1.2), White, false);
	NewBox(Chunk, R.Transform(S, 0, 790), FVector(14.5, 40.5, 0.6), Green, false);
	// pillars + booths on the lane lines
	for (double X : { -16.0, -13.5, -9.9, -6.3, 6.3, 9.9, 13.5, 16.0 })
	{
		NewBox(Chunk, R.Transform(S, X, 350), FVector(0.6, 0.6, 7), Concrete, true);
		if (FMath::Abs(X) < 15) NewBox(Chunk, R.Transform(S, X, 130), FVector(5, 1.2, 2.6), White, true);
	}
	FTransform T = R.Transform(S - 760, 0, 720, true);
	NewText(Chunk, Name, T, 220, FColor::White);
	NewText(Chunk, TEXT("NATIONAL HIGHWAYS & MOTORWAY POLICE"), R.Transform(S - 760, 0, 520, true), 70, FColor(255, 220, 80));
}

void AM2Road::AddSigns(FM2RoadChunk& Chunk, double S0, double S1)
{
	const FM2RoadData& R = FM2RoadData::Get();
	UMaterialInterface* Steel = Mats.FindRef(TEXT("steel"));
	UMaterialInterface* Sign = Mats.FindRef(TEXT("sign"));
	UMaterialInterface* White = Mats.FindRef(TEXT("white"));
	UMaterialInterface* Red = Mats.FindRef(TEXT("red"));

	auto Board = [&](double S, const FString& Top, const FString& Bottom)
	{
		for (double dx : { -1.8, 1.8 })
			NewBox(Chunk, R.Transform(S, -20.5 + dx, 250), FVector(0.15, 0.15, 5), Steel, true);
		NewBox(Chunk, R.Transform(S, -20.5, 450), FVector(0.1, 5.2, 2.4), Sign, false);
		NewText(Chunk, Top, R.Transform(S - 8, -20.5, 490, true), 55, FColor::White);
		NewText(Chunk, Bottom, R.Transform(S - 8, -20.5, 405, true), 70, FColor::White);
	};

	for (const FM2Place& P : R.GetPlaces())
	{
		const double S = FM2RoadData::KmToS(P.Km);   // game cm (1:10)
		const double Adv = S - 100 * 100.0;                  // 1 real km before
		if (P.Type == TEXT("toll") && S >= S0 && S < S1) AddTollPlaza(Chunk, FMath::Max(S, 2000.0), P.Name.ToUpper());
		if (P.Type == TEXT("ic") || P.Type == TEXT("services"))
		{
			if (Adv >= S0 && Adv < S1) Board(Adv, P.Name, TEXT("1 km"));
			if (S >= S0 && S < S1) Board(S, P.Name, P.Type == TEXT("services") ? TEXT("FUEL  FOOD  ->") : TEXT("EXIT ->"));
		}
		if ((P.Type == TEXT("river") || P.Type == TEXT("stream")) && S >= S0 && S < S1)
		{
			NewBox(Chunk, R.Transform(S, -19.5, 120), FVector(0.1, 3.6, 0.9), White, false);
			NewText(Chunk, P.Name, R.Transform(S - 8, -19.5, 120, true), 40, FColor(20, 60, 160));
		}
	}

	// kilometre posts (every real km = 100 game m) and speed limit signs (every 5 real km)
	for (double S = FMath::CeilToDouble(S0 / 10000.0) * 10000.0; S < S1; S += 10000.0)
	{
		const int32 Km = FMath::RoundToInt(S / 10000.0);
		NewBox(Chunk, R.Transform(S, -18.9, 50), FVector(0.12, 0.35, 1.0), White, false);
		NewText(Chunk, FString::FromInt(Km), R.Transform(S - 7, -18.9, 70, true), 22, FColor::Black);
		if (Km % 5 == 0)
		{
			const int32 Lim = R.SpeedLimitAt(S);
			NewBox(Chunk, R.Transform(S + 1500, -19.5, 140), FVector(0.1, 0.1, 2.8), Steel, false);
			UStaticMeshComponent* Ring = NewObject<UStaticMeshComponent>(this);
			Ring->SetStaticMesh(Cylinder());
			Ring->SetMaterial(0, Red);
			Ring->SetupAttachment(RootComponent);
			Ring->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			Ring->RegisterComponent();
			FTransform T = R.Transform(S + 1500, -19.5, 300);
			T.SetRotation(FQuat(FRotationMatrix::MakeFromZ(R.Forward(S + 1500)).Rotator()));
			T.SetScale3D(FVector(1.1, 1.1, 0.06));
			Ring->SetWorldTransform(T);
			Chunk.Extras.Add(Ring);
			UStaticMeshComponent* Inner = NewObject<UStaticMeshComponent>(this);
			Inner->SetStaticMesh(Cylinder());
			Inner->SetMaterial(0, White);
			Inner->SetupAttachment(RootComponent);
			Inner->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			Inner->RegisterComponent();
			T.SetLocation(T.GetLocation() - R.Forward(S + 1500) * 4);
			T.SetScale3D(FVector(0.85, 0.85, 0.02));
			Inner->SetWorldTransform(T);
			Chunk.Extras.Add(Inner);
			NewText(Chunk, FString::FromInt(Lim), R.Transform(S + 1500 - 8, -19.5, 300, true), 45, FColor::Black);
		}
	}
}
